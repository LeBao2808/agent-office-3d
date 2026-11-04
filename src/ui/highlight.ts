const KEYWORDS =
  'import|export|from|const|let|function|return|if|interface|describe|it|expect|new|true|false|async|await|type';

const TOKEN = new RegExp(
  [
    String.raw`(\/\/.*$|\/\*[\s\S]*?\*\/|^\s*\*.*$)`, // 1 comment
    String.raw`(\`(?:\\.|[^\`])*\`|'(?:\\.|[^'\n])*'|"(?:\\.|[^"\n])*")`, // 2 string
    String.raw`\b(${KEYWORDS})\b`, // 3 keyword
    String.raw`\b(\d+(?:\.\d+)?)\b`, // 4 number
    String.raw`^(#{1,6} .*)$`, // 5 markdown heading
  ].join('|'),
  'gm',
);

export function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Tiny highlighter; tolerant of half-typed code. */
export function highlight(code: string): string {
  return escapeHtml(code).replace(TOKEN, (m, comment, str, kw, num, heading) => {
    if (comment) return `<span class="tk-c">${m}</span>`;
    if (str) return `<span class="tk-s">${m}</span>`;
    if (kw) return `<span class="tk-k">${m}</span>`;
    if (num) return `<span class="tk-n">${m}</span>`;
    if (heading) return `<span class="tk-h">${m}</span>`;
    return m;
  });
}
