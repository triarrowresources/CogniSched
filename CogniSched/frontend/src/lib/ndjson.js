// Splits a streamed response into newline-delimited JSON events, even when one line arrives in several chunks.
// Lines that are not valid JSON are skipped.
export function ndjsonSplitter() {
  let buffer = '';
  const parse = lines => lines.map(line => line.trim()).filter(Boolean).flatMap(line => {
    try { return [JSON.parse(line)]; } catch { return []; }
  });
  return {
    push(text) {
      buffer += text;
      const lines = buffer.split('\n');
      buffer = lines.pop();
      return parse(lines);
    },
    flush() {
      const rest = buffer;
      buffer = '';
      return parse([rest]);
    },
  };
}
