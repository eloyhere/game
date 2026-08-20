/**
 * 一次性转换脚本：把仿真脚本里的 function 声明转换为箭头函数常量
 * （项目编码约定：禁止 function 关键字）。用法：node scripts/convert-functions.mjs
 */
import { readFileSync, writeFileSync } from 'node:fs';

const files = [
  'scripts/component-sim.mjs',
  'scripts/ui-layout-sim.mjs',
];

const pattern = /^(\s*)function\s+(\w+)\s*\(([^)]*)\)\s*\{/gm;

for (const file of files) {
  const source = readFileSync(file, 'utf8');
  const converted = source.replace(pattern, (_match, indent, name, params) => {
    return `${indent}const ${name} = (${params}) => {`;
  });
  if (converted !== source) {
    writeFileSync(file, converted, 'utf8');
    console.log(`converted: ${file}`);
  } else {
    console.log(`unchanged: ${file}`);
  }
}
