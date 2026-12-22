"""Offline v2 proof for a strict single-image OCI layout in a plain tar."""
from contextlib import nullcontext
import hashlib
import json
import re
import subprocess
import tempfile
import tarfile
import zlib

MAX_ARCHIVE = 2 << 30
MAX_STORED = 1 << 30
MAX_EXPANDED = 3 << 30
MAX_METADATA = 2 << 20
MAX_ENTRIES = 512
CHUNK = 65536
HEX = r'[0-9a-f]{64}'
OCI = 'application/vnd.oci.image.'
INDEX = OCI + 'index.v1+json'
MANIFEST = OCI + 'manifest.v1+json'
CONFIG = OCI + 'config.v1+json'
RAW = OCI + 'layer.v1.tar'
GZIP = RAW + '+gzip'
LABEL = 'org.opencontainers.image.revision'


def require(ok, message):
    if not ok:
        raise ValueError(message)


def unique(pairs):
    result = dict(pairs)
    # Docker's JSON decoder also accepts case-insensitive struct field names.
    require(len({key.casefold() for key in result}) == len(pairs), 'Duplicate JSON key')
    return result


def invalid_number(_):
    raise ValueError('Non-finite JSON number')


def parse(data):
    return json.loads(data.decode('utf-8'), object_pairs_hook=unique,
                      parse_constant=invalid_number)


def exact(stream, size):
    data = stream.read(size)
    require(len(data) == size, 'Truncated archive')
    return data


def chunks(stream, size):
    while size:
        block = exact(stream, min(size, CHUNK))
        size -= len(block)
        yield block


def scan(stream, expected):
    """Hash the complete stream and pin member offsets and bytes in the same pass."""
    total = hashlib.sha256()
    members = {}
    while True:
        header = exact(stream, 512)
        total.update(header)
        if not any(header):
            break
        require(len(members) < MAX_ENTRIES, 'Too many entries')
        # Decode one header only. Never follow tar extensions, links or sparse maps.
        info = tarfile.TarInfo.frombuf(header, 'ascii', 'strict')
        name = info.name
        directory = info.type == tarfile.DIRTYPE
        if directory:
            require(name in ('blobs', 'blobs/sha256') and info.size == 0,
                    'Unexpected directory')
        else:
            require(info.type in (b'0', b'\0') and (
                name in ('oci-layout', 'index.json', 'manifest.json') or
                re.fullmatch('blobs/sha256/' + HEX, name)), 'Unsafe or unsupported entry')
        raw = name.encode('ascii')
        require(header[:100] in (raw.ljust(100, b'\0'), (raw + b'/').ljust(100, b'\0'))
                and (directory or header[:100] == raw.ljust(100, b'\0'))
                and not any(header[345:]) and not any(header[157:257])
                and re.fullmatch(rb'[0-7]{11}[\x00 ]', header[124:136]),
                'Noncanonical tar header')
        require(name not in members, 'Duplicate entry')
        offset = stream.tell()
        require(offset + info.size <= MAX_ARCHIVE, 'Archive too large')
        digest = hashlib.sha256()
        for block in chunks(stream, info.size):
            digest.update(block)
            total.update(block)
        padding = exact(stream, -info.size % 512)
        require(not any(padding), 'Invalid padding')
        total.update(padding)
        if name.startswith('blobs/sha256/'):
            require(name.endswith('/' + digest.hexdigest()), 'Blob SHA256 mismatch')
        members[name] = offset, info.size, 'sha256:' + digest.hexdigest()
    zeros = 0
    while block := stream.read(CHUNK):
        require(stream.tell() <= MAX_ARCHIVE and not any(block), 'Invalid tar trailer')
        total.update(block)
        zeros += len(block)
    require(zeros >= 512 and zeros % 512 == 0, 'Missing tar terminator')
    require(total.hexdigest() == expected, 'Archive SHA256 mismatch')
    return members


def annotations(obj):
    values = obj.get('annotations', {})
    require(isinstance(values, dict) and all(isinstance(v, str) for v in values.values())
            and 'vnd.docker.reference.type' not in values
            and 'vnd.docker.reference.digest' not in values, 'Unsupported annotations')
    if 'platform' in obj:
        platform(obj['platform'])


def path(desc, media):
    require(isinstance(desc, dict) and desc.get('mediaType') in media
            and not set(desc).difference(('mediaType', 'digest', 'size', 'annotations', 'platform'))
            and type(desc.get('size')) is int and desc['size'] > 0
            and re.fullmatch('sha256:' + HEX, desc['digest']), 'Invalid OCI descriptor')
    annotations(desc)
    return 'blobs/sha256/' + desc['digest'][7:]


def platform(obj):
    require(obj['os'] == 'linux' and obj['architecture'] == 'amd64'
            and obj.get('variant', '') == '', 'Expected linux/amd64')


def layer_hash(stream, size, compressed, budget):
    stored = hashlib.sha256()
    expanded = hashlib.sha256()
    decoder = zlib.decompressobj(31) if compressed else None
    for block in chunks(stream, size):
        stored.update(block)
        while block:
            data = decoder.decompress(block, CHUNK) if decoder else block
            budget -= len(data)
            require(budget >= 0, 'Expanded layers too large')
            expanded.update(data)
            if not decoder:
                break
            require(not decoder.unused_data, 'Trailing gzip data')
            block = decoder.unconsumed_tail
    require(not decoder or decoder.eof, 'Incomplete gzip layer')
    return 'sha256:' + stored.hexdigest(), 'sha256:' + expanded.hexdigest(), budget


def verify(stream, expected, revision, target, *, loading=False):
    require(re.fullmatch(HEX, expected) and re.fullmatch('[a-f0-9]{40}', revision)
            and target == 'linux/amd64', 'Invalid trusted expectations')
    members = scan(stream, expected)

    def locate(name, descriptor=None):
        require(name in members, 'Missing archive member')
        offset, size, digest = members[name]
        if descriptor is not None:
            require((size, digest) == (descriptor['size'], descriptor['digest']),
                    'Descriptor size or SHA256 mismatch')
        stream.seek(offset)
        return size, digest

    def metadata(name, descriptor=None):
        size, digest = locate(name, descriptor)
        require(size <= MAX_METADATA, 'Metadata too large')
        data = exact(stream, size)
        require('sha256:' + hashlib.sha256(data).hexdigest() == digest, 'Metadata changed')
        return parse(data)

    require(metadata('oci-layout')['imageLayoutVersion'] == '1.0.0', 'Unsupported layout')
    index = metadata('index.json')
    annotations(index)
    images = index['manifests']
    require(type(index['schemaVersion']) is int and index['schemaVersion'] == 2
            and index.get('mediaType', INDEX) == INDEX and isinstance(images, list)
            and len(images) == 1 and images[0].get('mediaType') == MANIFEST
            and not {'artifactType', 'subject'} & index.keys(),
            'Export exactly one linux/amd64 image without attestations')
    image = images[0]
    manifest = metadata(path(image, (MANIFEST,)), image)
    require(type(manifest['schemaVersion']) is int and manifest['schemaVersion'] == 2
            and manifest.get('mediaType', MANIFEST) == MANIFEST
            and not {'artifactType', 'subject'} & manifest.keys(), 'Invalid image manifest')
    annotations(manifest)
    config = manifest['config']
    config_path = path(config, (CONFIG,))
    obj = metadata(config_path, config)
    platform(obj)
    require(obj['config']['Labels'][LABEL] == revision, 'Revision mismatch')
    layers = manifest['layers']
    ids = obj['rootfs']['diff_ids']
    require(obj['rootfs']['type'] == 'layers' and isinstance(layers, list)
            and isinstance(ids, list) and 0 < len(ids) == len(layers) <= MAX_ENTRIES,
            'Invalid layer count')
    names = [path(d, (RAW, GZIP)) for d in layers]
    if 'manifest.json' in members:
        legacy = metadata('manifest.json')
        require(isinstance(legacy, list) and len(legacy) == 1
                and legacy[0]['Config'] == config_path and legacy[0]['Layers'] == names,
                'Conflicting Docker manifest')
        if loading:
            require(legacy[0].get('RepoTags') in (None, []), 'Load requires an untagged archive')
    if loading:
        require(not {'org.opencontainers.image.ref.name', 'io.containerd.image.name'}
                & image.get('annotations', {}).keys(), 'Load requires an unnamed image')
    require(sum(d['size'] for d in layers) <= MAX_STORED, 'Stored layers too large')
    budget = MAX_EXPANDED
    for name, desc, diff in zip(names, layers, ids):
        size, digest = locate(name, desc)
        stored, actual, budget = layer_hash(stream, size, desc['mediaType'] == GZIP, budget)
        require(stored == digest and actual == diff, 'Layer SHA256 or diffID mismatch')
    return dict(version=2, archiveSHA256=expected, revision=revision, platform=target,
                index=members['index.json'][2], manifest=image['digest'],
                config=config['digest'], layers=[d['digest'] for d in layers], diffIDs=ids)


def check_loaded(proof, inspection, loaded_sha256, loaded_id):
    require(loaded_sha256 == proof['archiveSHA256'] and isinstance(inspection, list)
            and len(inspection) == 1, 'Expected one inspection from this controlled load')
    obj = inspection[0]
    require(obj['Id'] == loaded_id and loaded_id in (
        proof['config'], proof['manifest'], proof['index']), 'Unproven engine ID')
    require(obj['Os'] == 'linux' and obj['Architecture'] == 'amd64' and obj.get('Variant', '') == ''
            and obj['Config']['Labels'][LABEL] == proof['revision']
            and obj['RootFS']['Type'] == 'layers' and obj['RootFS']['Layers'] == proof['diffIDs'],
            'Inspection mismatch')
    return dict(proof, engineID=loaded_id)


def rollback(proof, config_id, compose, expected):
    require(config_id == proof['config'], 'Prior config ID mismatch')
    with compose.open('rb') as stream:
        data = stream.read(MAX_METADATA + 1)
    require(0 < len(data) <= MAX_METADATA and hashlib.sha256(data).hexdigest() == expected,
            'Prior Compose mismatch')
    return dict(archiveSHA256=proof['archiveSHA256'], configID=config_id,
                revision=proof['revision'], composeSHA256=expected)


def controlled_load(snapshot, proof):
    """Only import the private, already verified snapshot. Require an ID-only receipt."""
    snapshot.seek(0)
    receipt = subprocess.check_output(['docker', 'image', 'load'], stdin=snapshot,
                                      timeout=600).decode('ascii').strip()
    match = re.fullmatch(r'Loaded image ID: (sha256:' + HEX + ')', receipt)
    require(match and match[1] in (proof['config'], proof['manifest'], proof['index']),
            'Ambiguous or unexpected Docker load receipt')
    image = match[1]
    result = subprocess.check_output(['docker', 'image', 'inspect', image], timeout=60)
    require(len(result) <= MAX_METADATA, 'Inspection too large')
    return check_loaded(proof, parse(result), proof['archiveSHA256'], image)


def command(args):
    prior = args.prior_config_id, args.prior_compose, args.prior_compose_sha256
    require(all(prior) or all(x is None for x in prior), 'Incomplete rollback expectations')
    loading = args.command == 'load-portable'
    with (args.archive.open('rb') as source,
          (tempfile.TemporaryFile() if loading else nullcontext(source)) as stream):
        if loading:
            size = 0
            while block := source.read(CHUNK):
                size += len(block)
                require(size <= MAX_ARCHIVE, 'Archive too large')
                stream.write(block)
            stream.seek(0)
        proof = verify(stream, args.sha256, args.revision, args.platform, loading=loading)
        if all(prior):
            proof['rollback'] = rollback(proof, *prior)
        if loading:
            return controlled_load(stream, proof)
    if args.command == 'verify-portable-loaded':
        with args.inspect.open('rb') as stream:
            data = stream.read(MAX_METADATA + 1)
        require(len(data) <= MAX_METADATA, 'Inspection too large')
        proof = check_loaded(proof, parse(data), args.loaded_sha256, args.loaded_id)
    return proof
