/**
 * 상담 AI가 쓰는 「계산 도구」 — 세액 숫자는 AI가 직접 계산하지 않고 반드시 이 도구(우리 계산 엔진)를 거친다.
 *
 * TOOLS      : Claude API에 넘기는 도구 정의 (이름·설명·입력 형식)
 * runTool()  : 도구 이름과 입력을 받아 엔진을 실행하고 결과(JSON 문자열)를 돌려준다
 */

import { calcSaleIncomeTaxDetailed } from '../core/transfer-tax.js';
import { calcGiveTax } from '../core/gift-tax.js';
import { calcTakingTax } from '../core/acquisition-tax.js';
import { calcPropertyTax } from '../core/property-tax.js';
import { calcAggrTax } from '../core/comprehensive-tax.js';
import { calcInheritanceTax } from '../core/inheritance-tax.js';

const won = { type: 'integer', minimum: 0 };
const date = { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' };

const GIFT_REL = { 자녀: 1, 배우자: 2, 부모: 3, 기타친족: 4, 타인: 5 };

export const TOOLS = [
  {
    name: 'calc_transfer_tax',
    description: '양도소득세·지방소득세를 계산한다(주택·토지·건물·비사업용 토지·분양권, 실지거래가액). '
      + '1세대1주택 비과세(12억 초과분 과세), 장기보유특별공제, 조정대상지역 다주택 중과, 단기 보유 세율을 반영한다. '
      + '조합원입주권, 감면, 환산취득가액은 이 도구로 계산할 수 없다.',
    input_schema: {
      type: 'object',
      properties: {
        assetType: { type: 'string', enum: ['주택', '토지', '건물', '비사업토지', '분양권'] },
        acquireDate: { ...date, description: '취득일' },
        saleDate: { ...date, description: '양도일(예정일)' },
        salePrice: { ...won, description: '양도가액(원)' },
        acquirePrice: { ...won, description: '취득가액(원)' },
        expenseTotal: { ...won, description: '필요경비 합계(원): 취득세·중개수수료·자본적 지출 등' },
        stayYears: { type: 'number', minimum: 0, description: '거주기간(년) — 주택만' },
        isWvr: { type: 'string', enum: ['1세대1주택', '다주택', '기타'], description: '주택만. 1세대1주택 비과세 요건을 갖췄으면 1세대1주택' },
        ownCount: { type: 'integer', minimum: 0, description: '세대 보유 주택수 — 중과 판정' },
        isAdj: { type: 'integer', enum: [0, 1], description: '양도 주택이 조정대상지역이면 1' },
        unregistered: { type: 'boolean', description: '미등기 양도' },
        reformYear: { type: 'integer', description: '2026 세제개편안을 반영해 볼 때 양도연도(2027~). 현행법이면 0' },
      },
      required: ['assetType', 'acquireDate', 'saleDate', 'salePrice', 'acquirePrice'],
    },
  },
  {
    name: 'calc_gift_tax',
    description: '증여세를 계산한다(증여재산공제·세대생략 할증·신고세액공제 반영). 10년 내 동일인 사전증여 합산은 반영하지 않는다.',
    input_schema: {
      type: 'object',
      properties: {
        relation: { type: 'string', enum: Object.keys(GIFT_REL), description: '수증자가 증여자의 무엇인지 (자녀=직계비속, 부모=직계존속)' },
        skipGeneration: { type: 'boolean', description: '세대생략 증여(조부모→손자녀)' },
        giftPrice: { ...won, description: '증여재산가액(원)' },
        recipientAge: { type: 'integer', minimum: 0, description: '수증자 만 나이' },
      },
      required: ['relation', 'giftPrice', 'recipientAge'],
    },
  },
  {
    name: 'calc_acquisition_tax',
    description: '주택 취득세(농어촌특별세·지방교육세 포함)를 계산한다.',
    input_schema: {
      type: 'object',
      properties: {
        type: { type: 'string', enum: ['normal', 'inherit', 'give', 'give1s1h', 'pre'], description: 'normal=매매, inherit=상속, give=증여, give1s1h=1세대1주택자가 배우자·직계에게 증여, pre=분양권·입주권 취득' },
        price: { ...won, description: '취득가액(원)' },
        newHouseRate: { type: 'integer', enum: [0, 1, 3, 8, 12], description: '신규 분양 세율(%) 코드. 기존 주택이면 0' },
        inheritMulti: { type: 'integer', enum: [0, 1], description: '상속: 상속인이 다주택이면 1' },
        over85: { type: 'boolean', description: '전용면적 85㎡ 초과' },
        adjusted: { type: 'boolean', description: '조정대상지역' },
      },
      required: ['type', 'price'],
    },
  },
  {
    name: 'calc_property_tax',
    description: '주택 재산세(도시지역분·지방교육세 포함)를 계산한다.',
    input_schema: {
      type: 'object',
      properties: {
        houseType: { type: 'string', enum: ['1세대1주택', '공동명의1주택', '다주택'] },
        gongsi: { ...won, description: '공시가격(원)' },
      },
      required: ['houseType', 'gongsi'],
    },
  },
  {
    name: 'calc_comprehensive_tax',
    description: '주택 종합부동산세(농어촌특별세 포함)를 계산한다. 부부 공동명의는 각자 지분만큼 따로 계산해야 한다.',
    input_schema: {
      type: 'object',
      properties: {
        houseType: { type: 'string', enum: ['1세대1주택', '공동명의1주택', '다주택'] },
        adjusted: { type: 'boolean', description: '조정대상지역' },
        gongsi: { ...won, description: '공시가격 합계(원)' },
        holdYears: { type: 'number', minimum: 0, description: '보유기간(년) — 1세대1주택 세액공제' },
        age: { type: 'integer', minimum: 0, description: '소유자 만 나이 — 1세대1주택 세액공제' },
        propertyTax: { ...won, description: '재산세액(원) — 공제 계산용. 모르면 calc_property_tax 결과를 넣는다' },
        ownCount: { type: 'integer', minimum: 1, description: '보유 주택수' },
        reformYear: { type: 'integer', description: '2026 세제개편안 반영 시 귀속연도(2027~). 현행법이면 0' },
      },
      required: ['houseType', 'gongsi'],
    },
  },
  {
    name: 'calc_inheritance_tax',
    description: '상속세를 계산한다. 입력은 원 단위. heirs 의 relation 은 spouse·child·parent·sibling·other 중 하나.',
    input_schema: {
      type: 'object',
      properties: {
        deathDate: date,
        assets: {
          type: 'object',
          properties: { realEstate: won, financial: won, other: won, insurance: won, retirement: won, trust: won },
        },
        liabilities: {
          type: 'object',
          properties: { publicCharges: won, funeral: won, enshrine: won, debts: won, financialDebts: won },
        },
        priorGifts: {
          type: 'object',
          properties: { toHeirs: won, toOthers: won, heirGiftTaxBase: won, giftTaxPaid: won, spouseGiftTaxBase: won },
        },
        heirs: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              name: { type: 'string' },
              relation: { type: 'string', enum: ['spouse', 'child', 'parent', 'sibling', 'other'] },
              age: { type: 'integer', minimum: 0 },
              amount: won,
            },
            required: ['relation'],
          },
        },
        options: { type: 'object', properties: { spouseActual: won, cohabitHouse: won, reportOnTime: { type: 'boolean' } } },
      },
      required: ['assets', 'heirs'],
    },
  },
];

const n = (v) => Number(v) || 0;

const RUNNERS = {
  calc_transfer_tax: (p) => calcSaleIncomeTaxDetailed({
    ...p, expenses: { otherExpense: n(p.expenseTotal) },
  }),
  calc_gift_tax: (p) => {
    if (!(p.relation in GIFT_REL)) throw new Error(`relation 은 ${Object.keys(GIFT_REL).join('·')} 중 하나여야 합니다.`);
    return calcGiveTax(GIFT_REL[p.relation], p.skipGeneration ? 1 : 2, n(p.giftPrice), n(p.recipientAge));
  },
  calc_acquisition_tax: (p) => calcTakingTax(
    p.type, n(p.price), n(p.newHouseRate), n(p.inheritMulti), p.over85 ? 86 : 85, p.adjusted ? 1 : 0,
  ),
  calc_property_tax: (p) => calcPropertyTax(p.houseType, n(p.gongsi)),
  calc_comprehensive_tax: (p) => calcAggrTax(
    p.houseType, p.adjusted ? '조정지역' : '비조정지역', n(p.gongsi), n(p.holdYears), n(p.age), n(p.propertyTax),
    { reformYear: n(p.reformYear), ownCount: n(p.ownCount) || 1 },
  ),
  calc_inheritance_tax: (p) => calcInheritanceTax(p),
};

/**
 * 도구 실행. 엔진이 오류를 내면 isError=true 로 돌려줘 AI가 입력을 고쳐 다시 부를 수 있게 한다.
 * @returns {{ content: string, isError: boolean, result: object|null }}
 */
export function runTool(name, input) {
  const run = RUNNERS[name];
  if (!run) return { content: `알 수 없는 도구: ${name}`, isError: true, result: null };
  try {
    const result = run(input ?? {});
    return { content: JSON.stringify(result), isError: false, result };
  } catch (err) {
    return { content: `계산 오류: ${err.message}`, isError: true, result: null };
  }
}
