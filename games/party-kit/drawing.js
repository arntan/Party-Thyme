// A drawing is stored as vector strokes in a fixed 800x600 space: {w,h,s:[[colour,width,x1,y1,x2,y2,...],...]}.
// Colour 0-7 are the palette; 8 is the eraser (background colour). Drawings are validated on the server.
export const W = 800, H = 600, MAX_STROKES = 500, MAX_POINTS = 8000, MAX_CHARS = 60000;

export function cleanDrawing(raw) {
  if (typeof raw !== "string" || raw.length > MAX_CHARS) return { error: "That drawing is too big" };
  let d;
  try { d = JSON.parse(raw); } catch { return { error: "Invalid drawing" }; }
  if (!d || !Array.isArray(d.s)) return { error: "Invalid drawing" };
  if (d.s.length === 0) return { error: "Draw something first" };
  if (d.s.length > MAX_STROKES) return { error: "That drawing has too many strokes" };
  let points = 0;
  const s = [];
  for (const st of d.s) {
    if (!Array.isArray(st) || st.length < 4 || (st.length - 2) % 2) return { error: "Invalid drawing" };
    const [c, w, ...xy] = st;
    if (!Number.isInteger(c) || c < 0 || c > 8 || !Number.isInteger(w) || w < 1 || w > 60) return { error: "Invalid drawing" };
    points += xy.length / 2;
    if (points > MAX_POINTS) return { error: "That drawing has too many points" };
    for (let i = 0; i < xy.length; i++) {
      const v = xy[i], max = i % 2 ? H : W;
      if (!Number.isInteger(v) || v < 0 || v > max) return { error: "Invalid drawing" };
    }
    s.push([c, w, ...xy]);
  }
  if (s.every((st) => st[0] === 8)) return { error: "Draw something first" };
  return { data: JSON.stringify({ w: W, h: H, s }) };
}
