import type { Color } from 'chess.js';

export interface TrapDefinition {
  id: string; name: string; eco: string; opening: string; side: Color;
  setup: readonly string[]; mistake: string; line: readonly string[];
  targetFen: string; outcome: 'mate' | 'material'; explanation: string;
  sources: readonly { title: string; url: string }[];
}
const source = (slug: string) => [{ title: 'Opening Puzzles — учебная линия', url: `https://openingpuzzles.com/traps/${slug}/` }];

// Chess notation is factual data; explanations below are original Russian text.
// Only the documented branch is taught, not a claim that every reply is forced.
export const trapDefinitions: readonly TrapDefinition[] = [
  {
    id: 'legal', name: 'Мат Легаля', eco: 'C41', opening: 'Защита Филидора', side: 'w',
    setup: 'e4 e5 Nf3 d6 Bc4 Bg4 Nc3 g6 Nxe5'.split(' '), mistake: 'Bxd1',
    line: 'Bxf7+ Ke7 Nd5#'.split(' '), outcome: 'mate',
    targetFen: 'rn1q1bnr/ppp1kB1p/3p2p1/3NN3/4P3/8/PPPP1PPP/R1BbK2R b KQ - 2 7',
    explanation: 'Взятие ферзя оставило короля без защиты. Шах слоном на f7 выводит короля на e7; конь с c3 идёт на d5 и ставит мат при поддержке слона и второго коня.',
    sources: source('legals-mate'),
  },
  {
    id: 'blackburne', name: 'Ловушка Блэкберна — шиллинговый гамбит', eco: 'C50', opening: 'Итальянская партия', side: 'b',
    setup: 'e4 e5 Nf3 Nc6 Bc4 Nd4'.split(' '), mistake: 'Nxe5',
    line: 'Qg5 Nxf7 Qxg2 Rf1 Qxe4+ Be2 Nf3#'.split(' '), outcome: 'mate',
    targetFen: 'r1b1kbnr/pppp1Npp/8/8/4q3/5n2/PPPPBP1P/RNBQKR2 w Qkq - 2 8',
    explanation: 'Ферзь с g5 одновременно нападает на коня e5 и пешку g2. В выбранной ветке ферзь проникает на e4 с шахом. После перекрытия слоном конь ставит мат на f3: слон e2 не может его взять из-за связки по линии короля.',
    sources: source('blackburne-shilling-trap'),
  },
  {
    id: 'elephant', name: 'Ловушка «Слон» (Elephant Trap)', eco: 'D51', opening: 'Отказанный ферзевый гамбит', side: 'b',
    setup: 'd4 d5 c4 e6 Nc3 Nf6 Bg5 Nbd7 cxd5 exd5'.split(' '), mistake: 'Nxd5',
    line: 'Nxd5 Bxd8 Bb4+ Qd2 Bxd2+ Kxd2 Kxd8'.split(' '), outcome: 'material',
    targetFen: 'r1bk3r/pppn1ppp/8/3n4/3P4/8/PP1KPPPP/R4BNR w - - 0 10',
    explanation: 'Конь f6 связан с ферзём, а не с королём, поэтому может взять на d5. После потери ферзя чёрные дают промежуточный шах слоном на b4 и забирают белого ферзя. В конце этой ветки у чёрных лишний конь за пешку; это не мат.',
    sources: source('elephant-trap'),
  },
  {
    id: 'kieninger', name: 'Ловушка Кинингера', eco: 'A52', opening: 'Будапештский гамбит', side: 'b',
    setup: 'd4 Nf6 c4 e5 dxe5 Ng4 Bf4 Nc6 Nf3 Bb4+ Nbd2 Qe7 a3 Ngxe5'.split(' '), mistake: 'axb4',
    line: ['Nd3#'], outcome: 'mate',
    targetFen: 'r1b1k2r/ppppqppp/2n5/8/1PP2B2/3n1N2/1P1NPPPP/R2QKB1R w KQkq - 1 9',
    explanation: 'Взятие слона не устраняет угрозу коня e5. Ход на d3 даёт мат: пешка e2 связана ферзём e7 с королём и не может взять коня, а поля отхода короля заняты своими фигурами.',
    sources: source('kieninger-trap'),
  },
  {
    id: 'englund', name: 'Ловушка в гамбите Энглунда', eco: 'A40', opening: 'Гамбит Энглунда', side: 'b',
    setup: 'd4 e5 dxe5 Nc6 Nf3 Qe7 Bf4 Qb4+ Bd2 Qxb2'.split(' '), mistake: 'Bc3',
    line: 'Bb4 Qd2 Bxc3 Qxc3 Qc1#'.split(' '), outcome: 'mate',
    targetFen: 'r1b1k1nr/pppp1ppp/2n5/4P3/8/2Q2N2/P1P1PPPP/RNq1KB1R w KQkq - 1 9',
    explanation: 'Слон с b4 связывает белого слона на c3 с королём. В этой ветке размен на c3 отвлекает ферзя с d2. Чёрный ферзь ставит мат по первой горизонтали с c1; белому ферзю мешает собственная пешка c2.',
    sources: source('englund-gambit-trap'),
  },
];
