// Generate the OpenUI program from the box office's current inventory. A new
// stream can have fewer buttons, so labels, layers and bindings move together.
import { pairs } from './booking.ts';

export const films = {
  space: {
    title: 'Echo Nine',
    pitch: 'A pilot hears her own voice from a moon no one has reached.',
    screen: 'Screen 1',
    time: '8:30 pm',
    price: 24,
  },
  comedy: {
    title: 'Plus Two',
    pitch: 'Two strangers crash the same wedding. Both claim to be the best man.',
    screen: 'Screen 2',
    time: '7:15 pm',
    price: 18,
  },
  mystery: {
    title: 'Low Water',
    pitch: 'At low tide, a lighthouse keeper finds a door in the sea floor.',
    screen: 'Screen 3',
    time: '9:10 pm',
    price: 20,
  },
};

// Coordinates in the auditorium's 640 × 330 viewBox. A pale seat is
// available, a gold seat has a check, and sold seats have no action layer.
function chair(label: string, x: number, y: number, free: boolean) {
  const cushion = free ? `$${label} ? "#FFCC66" : "#ECE6FF"` : '"#46405F"';
  const base = free ? `$${label} ? "#C6772F" : "#9890C1"` : '"#302B47"';
  const shapes = [
    `Rect(${x - 29},${y - 8},58,34,${base},"none",0,1,10)`,
    `Rect(${x - 24},${y - 21},48,36,${cushion},"#19152C",3,1,9)`,
  ];
  if (free) shapes.push(`SvgText($${label} ? "✓" : "${label}",${x},${y + 4},19,"#19152C","middle","semibold")`);
  return shapes.join(',');
}

export function program(film: keyof typeof films, date: string, busy: string[]): string[] {
  const { title, pitch, time, screen, price } = films[film];
  const available = pairs.filter((pair) => !busy.includes(pair));
  const intro = [
    'root = Col([film, pitch, showing, plan], 3)',
    `film = Title("${title}", "2xl")`,
    `pitch = Text("${pitch}", "lg")`,
    `showing = Text("${date}   ·   ${time}   ·   ${screen}   ·   $${price} each", "md", "muted")`,
  ];
  if (!available.length) return [...intro, 'plan = Title("No pairs left. Choose another film.", "lg")'];
  const seats = available.flatMap((pair) => pair.split(' '));
  const room = [
    'Rect(0,0,640,330,"#19152C","none",0,1,24)',
    'Path("M52 39Q320 -12 588 39L588 46Q320 -4 52 46Z","#FFCD66","none",0)',
    'Path("M52 47Q320 -3 588 47L540 73Q320 36 100 73Z","#372D3B","none",0)',
    'SvgText("S C R E E N",320,51,17,"#FFDC94","middle","semibold")',
  ];
  const layers = new Map<string, string>();
  for (const [row, letter] of ['A', 'B', 'C', 'D'].entries()) {
    const y = 94 + row * 59;
    for (const x of [18, 622]) room.push(`SvgText("${letter}",${x},${y + 16},20,"#BCB3D9","middle","semibold")`);
    for (let i = 0; i < 8; i++) {
      const label = `${letter}${i + 1}`;
      const free = seats.includes(label);
      const shapes = chair(label, 68 + 72 * i, y + Math.round((i - 3.5) ** 2), free);
      if (free) layers.set(label, `seat${label} = G([${shapes}])`);
      else room.push(shapes);
    }
  }
  const select = seats.map((s) => `@Set($${s}, $pick == "${s}" ? ($${s} ? false : count < 2) : $${s})`);
  const selected = seats.map((s) => `$${s} ? "${s}" : ""`);
  return [
    ...intro,
    '$pick = ""',
    ...seats.map((s) => `$${s} = false`),
    `count = ${seats.map((s) => `($${s} ? 1 : 0)`).join(' + ')}`,
    `room = Svg([house, ${seats.map((s) => 'seat' + s).join(', ')}], "0 0 640 330", "Available pairs: ${available.join(', ')}")`,
    `house = G([${room.join(',')}])`,
    `plan = InteractiveSvg($pick, room, ${JSON.stringify(['', ...seats])}, Action([${select.join(', ')}]), [${selected.join(', ')}])`,
    ...seats.map((s) => layers.get(s)!),
  ];
}
