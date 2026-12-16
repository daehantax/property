/**
 * 법정동코드 코드표 만들기
 *
 * 입력: 행정표준코드관리시스템(code.go.kr) → 법정동코드 조회 → 「법정동코드 전체자료」(법정동코드 전체자료.txt)
 *       탭으로 나뉜 3열: 법정동코드 · 법정동명 · 폐지여부(존재/폐지) — 글자 인코딩은 CP949(EUC-KR) 또는 UTF-8
 * 출력: src/core/efile/bjd-table.js (폐지되지 않은 읍·면·동·리 코드만, 시·군·구별로 압축)
 *
 * 사용: node scripts/build-bjd-table.js "법정동코드 전체자료.txt" [기준일 YYYY-MM-DD]
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { encodeBjdTable } from '../src/core/efile/bjd-address.js';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const [, , src, asOf = ''] = process.argv;
if (!src) { process.stderr.write('사용: node scripts/build-bjd-table.js <법정동코드 전체자료.txt> [기준일]\n'); process.exit(1); }

const buf = fs.readFileSync(src);
let text = new TextDecoder('utf-8', { fatal: false }).decode(buf);
if (text.includes('�')) text = new TextDecoder('euc-kr').decode(buf);
text = text.replace(/^﻿/, '');

const rows = [];
let total = 0, abolished = 0;
for (const line of text.split(/\r?\n/)) {
  const cols = line.split(/\t|,/).map((c) => c.trim().replace(/^"|"$/g, ''));
  if (!/^\d{10}$/.test(cols[0] || '')) continue;      // 머리줄·빈 줄
  total += 1;
  if (cols[2] && cols[2] !== '존재') { abolished += 1; continue; }
  rows.push([cols[0], cols[1]]);
}
if (rows.length < 10000) { process.stderr.write(`코드가 ${rows.length}개뿐입니다. 전체자료 파일이 맞는지 확인하세요.\n`); process.exit(1); }

const data = encodeBjdTable(rows);
const out = `/**
 * 법정동코드 코드표 (자동 생성 — 직접 고치지 말 것)
 * 출처: 행정표준코드관리시스템(code.go.kr) 「법정동코드 전체자료」${asOf ? ` · 기준일 ${asOf}` : ''}
 * 전체 ${total}개 중 폐지 ${abolished}개를 빼고, 시·군·구 단위 코드를 뺀 읍·면·동·리 코드만 담음
 * 만든 방법: node scripts/build-bjd-table.js <파일> [기준일]
 */
export const BJD_SOURCE = ${JSON.stringify({ source: 'code.go.kr 법정동코드 전체자료', asOf, total, abolished })};
export const BJD_DATA = ${JSON.stringify(data)};
`;
fs.writeFileSync(path.join(root, 'src/core/efile/bjd-table.js'), out);
process.stdout.write(`법정동코드 ${rows.length}개(폐지 ${abolished}개 제외) → src/core/efile/bjd-table.js ${Math.round(out.length / 1024)}KB\n`);
