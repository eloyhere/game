/**
 * 一次性修复脚本：修复 math-smoke.ts 因编码往返丢失的字符。
 * 规则：
 *  1. 行注释（// 或单行 /*）内紧跟“?”（含 U+FFFD）之后若出现代码（缩进+标识符/括号），
 *     说明原换行被吞并 → 在该“?”处拆行，恢复代码行。
 *  2. 行内单引号数为奇数（字符串未闭合）时，把字符串内紧跟 , ) ; 或行尾的
 *     丢失字符（? 或 U+FFFD）补回为单引号，直到引号数平衡。
 * 用法：node scripts/repair-smoke.mjs
 */
import { readFileSync, writeFileSync } from 'node:fs';

const file = 'scripts/math-smoke.ts';
const quoteCount = (s) => (s.match(/'/g) || []).length;
const isCommentLine = (trimmed) =>
  trimmed.startsWith('//') || (trimmed.startsWith('/*') && trimmed.includes('*/'));

const looksLikeCode = (tail) =>
  /^\s*(check\s*\(|console\.|if\s*\(|await\s|const\s|let\s|for\s|while\s|return\b)/.test(tail)
  || (/^\s*[\]})\w]/.test(tail) && tail.slice(0, 14).includes(';'));

const splitMergedCode = (lines) => {
  const out = [];
  for (const line of lines) {
    const trimmed = line.trim();
    // 行尾注释（代码 + // 注释）被吞并换行的情况：// 之后出现“?”且其后跟着代码
    const commentStart = line.indexOf('//');
    if (commentStart >= 0 && (line.includes('?') || line.includes('\uFFFD'))) {
      let lastBad = -1;
      for (let i = commentStart; i < line.length; i++) {
        if (line[i] === '?' || line[i] === '\uFFFD') lastBad = i;
      }
      if (lastBad > commentStart) {
        const tail = line.slice(lastBad + 1);
        if (looksLikeCode(tail)) {
          out.push(line.slice(0, lastBad));
          out.push(tail);
          continue;
        }
      }
    }
    if (!isCommentLine(trimmed)) {
      out.push(line);
      continue;
    }
    // 纯注释行被吞并换行：注释内“?”后接代码
    let lastBad = -1;
    for (let i = 0; i < line.length; i++) {
      if (line[i] === '?' || line[i] === '\uFFFD') lastBad = i;
    }
    if (lastBad < 0) {
      out.push(line);
      continue;
    }
    const tail = line.slice(lastBad + 1);
    if (looksLikeCode(tail)) {
      out.push(line.slice(0, lastBad));
      out.push(tail);
    } else {
      out.push(line);
    }
  }
  return out;
};

const fixQuotes = (lines) =>
  lines.map((line) => {
    if (line.includes('\uFFFD')) line = line.replace(/\uFFFD/g, '?');
    if (!line.includes('?')) return line;
    const trimmed = line.trim();
    if (isCommentLine(trimmed)) return line;
    if (quoteCount(line) % 2 === 0) return line;
    for (let i = line.length - 1; i >= 0; i--) {
      if (line[i] !== '?') continue;
      const next = line[i + 1];
      if (next === (void 0) || next === ',' || next === ')' || next === ';' || next === ' ') {
        const candidate = line.slice(0, i) + "'" + line.slice(i + 1);
        if (quoteCount(candidate) % 2 === 0) return candidate;
      }
    }
    return line;
  });

let lines = readFileSync(file, 'utf8').split('\n');
let inBlockComment = false;
lines = lines.flatMap((line) => {
  if (inBlockComment) {
    if (line.includes('*/')) inBlockComment = false;
    return [line];
  }
  const trimmed = line.trim();
  if (trimmed.startsWith('/*') && !line.includes('*/')) {
    inBlockComment = true;
    return [line];
  }
  return [line];
});

// 撤销此前的误拆行：上一行是注释且以“?”结尾，本行只有中文/全角/°（…）等注释续文
const unsplit = (lines) => {
  const out = [];
  for (const line of lines) {
    const prev = out[out.length - 1] ?? '';
    const trimmed = line.trim();
    const isContinuation = trimmed.length > 0
      && !trimmed.startsWith('//')
      && !/[;'"]/.test(trimmed)
      && /^[\u4e00-\u9fff\u3000-\u303f\uff08\uff09\u2014\u2015\u00b0\u00d7\u03b8\u03c0?\d\s)\]]/.test(trimmed)
      && prev.trim().startsWith('//')
      && /[?\uFFFD]$/.test(prev);
    if (isContinuation) {
      out[out.length - 1] = `${prev}${trimmed}`;
      continue;
    }
    out.push(line);
  }
  return out;
};

lines = unsplit(lines);

for (let pass = 0; pass < 6; pass++) {
  const merged = splitMergedCode(lines);
  const fixed = fixQuotes(merged);
  if (JSON.stringify(fixed) === JSON.stringify(lines)) break;
  lines = fixed;
}

writeFileSync(file, lines.join('\n'), 'utf8');
console.log('repair pass done, lines:', lines.length);
