import { type Beard, faceLook, type Hair, type Outline, tone } from './faces';

type Spot = readonly [x: number, y: number];
const line = (spots: readonly Spot[]) => spots.map(([x, y]) => `${x},${y}`).join(' ');
const mirror = (spots: readonly Spot[]): Spot[] => spots.map(([x, y]): Spot => [120 - x, y]);
/** A shape that is the same on both sides, from its right half, which goes from the top to the bottom. */
const both = (half: readonly Spot[]) => [...half, ...mirror(half).reverse()];

/** The right half of each head, from the top to the chin. */
const heads: Record<Outline, Spot[]> = {
  narrow: [[70, 27], [79, 36], [82, 52], [80, 68], [73, 81], [65, 88]],
  round: [[71, 27], [82, 36], [86, 53], [83, 69], [74, 81], [66, 86]],
  square: [[72, 27], [82, 36], [84, 53], [83, 71], [77, 82], [68, 88]],
  heart: [[72, 27], [83, 37], [85, 52], [80, 67], [71, 80], [63, 87]],
};

/** Hair behind the head */
const behind: Partial<Record<Hair, Spot[]>> = {
  bob: both([[74, 14], [90, 27], [95, 48], [94, 72], [87, 82], [70, 80]]),
  long: both([[73, 14], [89, 25], [95, 46], [96, 78], [101, 102], [84, 108], [70, 92]]),
  curls: both([[70, 7], [84, 10], [94, 21], [99, 35], [97, 49], [103, 61], [96, 75], [86, 82], [70, 74]]),
  tail: [[84, 30], [98, 33], [106, 48], [104, 68], [98, 84], [93, 70], [90, 52]],
  waves: both([[72, 14], [86, 22], [91, 38], [90, 56], [86, 64], [70, 60]]),
};

/** Hair on the head. The second shape catches the light, or is the other side of a bald head. */
const front: Record<Hair, [Spot[], Spot[]]> = {
  bob: [[[42, 19], [60, 13], [79, 19], [89, 33], [88, 53], [82, 45], [74, 40], [47, 40], [38, 45], [32, 53], [31, 33]], [[42, 19], [60, 13], [70, 16], [56, 40], [47, 40], [36, 36]]],
  long: [[[42, 18], [62, 12], [80, 18], [90, 33], [89, 58], [82, 44], [68, 29], [50, 42], [38, 46], [31, 58], [30, 33]], [[42, 18], [62, 12], [68, 29], [50, 42], [38, 40]]],
  bun: [[[44, 21], [60, 16], [77, 21], [87, 35], [86, 47], [77, 35], [60, 29], [43, 35], [34, 47], [33, 35]], [[44, 21], [60, 16], [60, 29], [43, 35], [36, 38]]],
  curls: [[[36, 22], [48, 11], [63, 9], [78, 14], [89, 26], [90, 42], [83, 37], [76, 42], [67, 34], [57, 41], [47, 34], [40, 43], [32, 45], [29, 33]], [[36, 22], [48, 11], [63, 9], [57, 27], [47, 34], [35, 36]]],
  pixie: [[[41, 22], [56, 14], [76, 18], [88, 31], [87, 49], [82, 42], [78, 34], [58, 41], [39, 39], [34, 48], [32, 34]], [[41, 22], [56, 14], [70, 17], [58, 41], [39, 39]]],
  tail: [[[42, 21], [60, 15], [78, 20], [88, 34], [86, 48], [79, 37], [66, 30], [44, 38], [34, 48], [32, 34]], [[42, 21], [60, 15], [66, 30], [44, 38], [36, 38]]],
  parted: [[[40, 25], [48, 16], [70, 14], [84, 22], [88, 36], [85, 49], [81, 39], [66, 33], [49, 29], [40, 38], [35, 48], [33, 35]], [[48, 16], [70, 14], [66, 33], [49, 29]]],
  crew: [[[42, 24], [50, 18], [70, 18], [79, 24], [85, 36], [83, 46], [78, 34], [60, 31], [42, 34], [37, 46], [35, 36]], [[42, 24], [50, 18], [62, 18], [60, 31], [42, 34]]],
  waves: [[[38, 24], [50, 13], [66, 16], [80, 14], [89, 28], [87, 44], [79, 36], [70, 40], [59, 33], [47, 39], [39, 36], [33, 47], [31, 32]], [[38, 24], [50, 13], [66, 16], [59, 33], [47, 39], [39, 36]]],
  bald: [[[81, 37], [86, 42], [88, 50], [86, 61], [82, 57], [82, 47]], [[39, 37], [34, 42], [32, 50], [34, 61], [38, 57], [38, 47]]],
  swept: [[[41, 26], [46, 13], [64, 8], [80, 14], [88, 29], [85, 47], [80, 35], [60, 29], [41, 35], [35, 47], [33, 35]], [[41, 26], [46, 13], [64, 8], [60, 29], [41, 35]]],
};

const beards: Partial<Record<Beard, Spot[]>> = {
  full: both([[84, 57], [82, 74], [75, 87], [66, 94], [60, 95]]).concat([[37, 60], [45, 66], [60, 65], [75, 66], [83, 60]]),
  moustache: both([[62, 66], [70, 67], [75, 73], [66, 72], [60, 70]]),
};

interface Props {
  /** The number of the face. */
  face: number;
  age: number;
  /** In pixels. */
  size: number;
  /** Smiles with an open mouth. */
  isGlad?: boolean;
}

/** A portrait for a number, cut from a few flat shapes like everything else in the 3D world of the game. The name stands beside it. */
export function Face({ face, age, size, isGlad = false }: Props) {
  const look = faceLook(face, age);
  const { skin, hairColour: hair, jacket, back, shirt } = look;
  const head = both(heads[look.outline]);
  const [mass, light] = front[look.hair];
  const [dark, bright] = [tone(skin, -0.14), tone(skin, 0.22)];
  const isCovered = look.onHead !== 'nothing';
  const brow = (x: number): Spot[] => [[x - 7, 46 + look.brows * 1.5], [x - 1, 43.5], [x + 6, 45 + look.brows], [x + 6, 47 + look.brows], [x - 1, 46], [x - 7, 48 + look.brows * 1.5]];
  return (
    <svg className={isGlad ? 'face is-glad' : 'face'} viewBox="0 0 120 120" width={size} height={size} aria-hidden="true">
      <rect width="120" height="120" fill={back} />
      <polygon points="0,0 74,0 0,92" fill={tone(back, 0.1)} />
      <polygon points="120,30 120,120 46,120" fill={tone(back, -0.14)} />
      {behind[look.hair] && <polygon points={line(behind[look.hair]!)} fill={tone(hair, -0.28)} />}
      {look.hair === 'bun' && <><polygon points="50,14 53,5 62,2 70,6 72,14 66,20 55,20" fill={tone(hair, -0.12)} /><polygon points="50,14 53,5 62,2 60,16" fill={tone(hair, 0.1)} /></>}
      {/* Shoulders, collar and neck */}
      <polygon points="8,120 14,105 38,96 60,101 82,96 106,105 112,120" fill={jacket} />
      <polygon points="82,96 106,105 112,120 74,120 66,104" fill={tone(jacket, -0.2)} />
      <polygon points="8,120 14,105 38,96 33,120" fill={tone(jacket, 0.14)} />
      <polygon points="45,94 75,94 60,116" fill={shirt} />
      <polygon points="48,74 72,74 74,96 60,106 46,96" fill={dark} />
      <polygon points="48,82 72,82 73,90 60,97 47,90" fill={tone(skin, -0.26)} />
      <polygon points="38,96 46,91 58,108 50,117" fill={tone(jacket, 0.26)} />
      <polygon points="82,96 74,91 62,108 70,117" fill={tone(jacket, 0.04)} />
      {/* Ears */}
      {[false, true].map((isRight) => {
        const ear: Spot[] = [[39, 50], [33, 49], [32, 57], [35, 64], [40, 64]];
        return <polygon key={String(isRight)} points={line(isRight ? mirror(ear) : ear)} fill={isRight ? tone(skin, -0.22) : dark} />;
      })}
      {look.hasEarrings && <><circle cx="34.5" cy="66" r="2" fill="#f2cf6b" /><circle cx="85.5" cy="66" r="2" fill="#d9b04c" /></>}
      {/* The head: one side in the light, the other one in the shade */}
      <polygon points={line(head)} fill={skin} />
      <polygon points={line([[66, 27], ...heads[look.outline], [60, 88], [68, 70], [73, 52]])} fill={dark} />
      <polygon points="41,37 58,31 56,43 40,47" fill={bright} />
      <polygon points="39,60 50,58 53,68 44,73" fill={tone(skin, 0.12)} />
      <polygon points="42,62 50,60 52,67 45,69" fill="#e2604a" opacity="0.18" />
      <polygon points="70,60 78,62 75,69 68,67" fill="#e2604a" opacity="0.2" />
      {look.hasFreckles && [[45, 62], [48.5, 64.5], [51, 61.5], [70, 62], [73, 64.5], [75.5, 61.5]].map(([x, y]) => <circle key={x} cx={x} cy={y} r="0.9" fill={tone(skin, -0.35)} />)}
      {beards[look.beard] && <polygon points={line(beards[look.beard]!)} fill={hair} />}
      {look.beard === 'full' && <polygon points="37,60 45,66 60,65 60,95 54,94 45,87 38,74" fill={tone(hair, 0.12)} />}
      {look.beard === 'stubble' && <polygon points={line(beards.full!)} fill={hair} opacity="0.2" />}
      {/* Eyes, brows and nose */}
      {[49, 71].map((x) => (
        <g key={x}>
          {isGlad ? <path d={`M${x - 4.5} 55.5 Q${x} 49.5 ${x + 4.5} 55.5`} fill="none" stroke="#231c1a" strokeWidth="2.4" strokeLinecap="round" /> : (
            <>
              <ellipse cx={x} cy="53.5" rx="4.4" ry="3.7" fill="#fbf7f1" />
              <circle cx={x + 0.4} cy="53.7" r="2.9" fill="#231c1a" />
              <circle cx={x - 0.6} cy="52.5" r="0.9" fill="#fff" />
            </>
          )}
          <polygon points={line(x < 60 ? brow(x) : mirror(brow(120 - x)))} fill={tone(hair, -0.15)} />
        </g>
      ))}
      {age >= 50 && <path d="M42 58.5q3 2.5 7 2M78 58.5q-3 2.5-7 2" fill="none" stroke={tone(skin, -0.28)} strokeWidth="1.2" strokeLinecap="round" />}
      <polygon points="59,51 63,64 54,66" fill={tone(skin, 0.16)} />
      <polygon points="59,51 66,65 60,68 54,66 62,64" fill={tone(skin, -0.24)} />
      {isGlad ? <><path d="M50 73 Q60 76 70 73 Q68 83 60 83 Q52 83 50 73z" fill="#7a2c26" /><path d="M51.5 73.6 Q60 76 68.5 73.6 L67.6 76.6 Q60 78.6 52.4 76.6z" fill="#fff" /></>
        : <path d="M51 74.5 Q60 80.5 69 74" fill="none" stroke={look.beard === 'full' ? '#f0c1ab' : tone(skin, -0.58)} strokeWidth="2.6" strokeLinecap="round" />}
      {/* Hair, or what hides it */}
      <polygon points={line(isCovered && look.hair !== 'bald' ? [[37, 36], [83, 36], [87, 40], [86, 54], [81, 50], [80, 38], [40, 38], [39, 50], [34, 54], [33, 40]] : mass)} fill={hair} />
      {(!isCovered || look.hair === 'bald') && <polygon points={line(light)} fill={tone(hair, 0.16)} />}
      {look.onHead === 'cap' && (
        <>
          <polygon points="33,37 36,21 48,11 72,11 84,21 87,37" fill={jacket} />
          <polygon points="33,37 36,21 48,11 60,11 56,37" fill={tone(jacket, 0.18)} />
          <polygon points="30,37 90,37 97,44 78,42 42,42 23,44" fill={tone(jacket, -0.3)} />
          <polygon points="52,20 68,20 66,31 54,31" fill={shirt} />
        </>
      )}
      {look.onHead === 'beanie' && (
        <>
          <polygon points="34,34 37,19 49,9 71,9 83,19 86,34" fill={shirt} />
          <polygon points="34,34 37,19 49,9 58,9 54,34" fill={tone(shirt, 0.35)} />
          <polygon points="71,9 83,19 86,34 74,34" fill={tone(shirt, -0.16)} />
          <polygon points="31,31 89,31 89,41 31,41" fill={tone(jacket, -0.08)} />
          <polygon points="31,31 52,31 50,41 31,41" fill={tone(jacket, 0.14)} />
        </>
      )}
      {look.hasGlasses && (
        <g fill="#ffffff22" stroke="#20262c" strokeWidth="2">
          <polygon points="41,48 57,48 57,58 53,61 45,61 41,58" /><polygon points="63,48 79,48 79,58 75,61 67,61 63,58" /><path d="M57 51.5h6M41 51l-6-1.5M79 51l6-1.5" fill="none" />
        </g>
      )}
    </svg>
  );
}
