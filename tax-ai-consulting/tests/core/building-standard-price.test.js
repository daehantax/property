/**
 * 건물 기준시가 — 국세청 「2026년 건물 기준시가 계산방법 해설」 계산사례(책 54~72쪽) 대조
 */
import { describe, it, expect } from 'vitest';
import {
  calcBuildingStandardPrice, calcMechanicalParking, residualRate, locationIndex,
  weightedLandPrice, adjustmentRate, findStructure, findUse, BSP_USES, BSP_STRUCTURES,
} from '../../src/core/building-standard-price.js';

const one = (purpose, landPrice, common, part) =>
  calcBuildingStandardPrice({ purpose, landPrice, ...common, parts: [part] });

describe('책 계산사례 — 1. 2026년 개정사항 반영 (54~58쪽)', () => {
  it('가. 목구조 근린생활시설 (상속) → 598,000원/㎡, 56,810,000원', () => {
    const r = one('inherit', 964_000, { topFloors: 1, totalArea: 95 },
      { structure: 'woodframe', use: 41, area: 95, builtYear: 2009, roof: 2 });
    const p = r.parts[0];
    expect(p.structureIndex).toBe(115);
    expect(p.locIndex).toBe(102);
    expect(p.residual.rate).toBe(0.694);
    expect(p.adjustment.rate).toBe(0.9);       // 구조지수 115 ≥ 100 → 지붕 조정 없음, Ⅱ 5층 이하만
    expect(p.perM2).toBe(598_000);
    expect(r.total).toBe(56_810_000);
  });
  it('나. 직업훈련소 (양도) → 350,000원/㎡, 181,587,000원', () => {
    const r = one('transfer', 3_500_000, { topFloors: 2, totalArea: 518.82 },
      { structure: 'cembrick', use: 33, area: 518.82, builtYear: 1998, roof: 1 });
    expect(r.parts[0].useIndex).toBe(102);
    expect(r.parts[0].locIndex).toBe(120);
    expect(r.parts[0].residual.rate).toBe(0.37);
    expect(r.parts[0].adjApplied).toBe(false);
    expect(r.parts[0].perM2).toBe(350_000);
    expect(r.total).toBe(181_587_000);
  });
  it('다. 노인주거복지시설 (양도) → 459,000원/㎡, 390,480,480원', () => {
    const r = one('transfer', 1_115_000, {}, { structure: 'rc', use: 35, area: 850.72, builtYear: 2004 });
    expect(r.parts[0].useIndex).toBe(85);
    expect(r.parts[0].locIndex).toBe(104);
    expect(r.parts[0].perM2).toBe(459_000);
    expect(r.total).toBe(390_480_480);
  });
  it('라. 경로당 (상속) → 421,000원/㎡, 31,701,300원', () => {
    const r = one('inherit', 1_450_000, { topFloors: 1, totalArea: 75.3 },
      { structure: 'rc', use: 35, area: 75.3, builtYear: 2004, roof: 2 });
    expect(r.parts[0].locIndex).toBe(106);
    expect(r.parts[0].adjustment.rate).toBe(0.9);
    expect(r.parts[0].perM2).toBe(421_000);
    expect(r.total).toBe(31_701_300);
  });
  it('마. 유흥주점 · 위치지수 160~200만 (양도) → 238,000원/㎡, 285,680,920원', () => {
    const r = one('transfer', 1_730_000, {}, { structure: 'lightsteel', use: 15, area: 1200.34, builtYear: 2001 });
    expect(r.parts[0].locIndex).toBe(108);
    expect(r.parts[0].residual.rate).toBe(0.25);
    expect(r.parts[0].perM2).toBe(238_000);
    expect(r.total).toBe(285_680_920);
  });
});

describe('책 계산사례 — 2. 일반 계산 사례 (59~66쪽)', () => {
  it('가. 자원순환관련시설 (양도) → 226,380,000원', () => {
    const r = one('transfer', 47_300, {}, { structure: 'steel', use: 54, area: 660, builtYear: 2009 });
    expect(r.parts[0].residual.rate).toBe(0.6175);
    expect(r.parts[0].perM2).toBe(343_000);
    expect(r.total).toBe(226_380_000);
  });
  it('나. 창고시설 (상속) → 127,872,000원', () => {
    // 책은 조정률 0.90(5층 이하)만 적용 — 철골조(95)의 패널지붕 조정(0.8)은 반영하지 않은 사례라 지붕은 미입력
    const r = one('inherit', 859_000, { topFloors: 1, totalArea: 432 },
      { structure: 'steel', use: 52, area: 432, builtYear: 2005 });
    expect(r.parts[0].adjustment.rate).toBe(0.9);
    expect(r.parts[0].perM2).toBe(296_000);
    expect(r.total).toBe(127_872_000);
  });
  it('다. 단독주택 265㎡ (상속) → 조정률 1.20, 68,105,000원', () => {
    const r = one('inherit', 960_700, { topFloors: 1, totalArea: 265 },
      { structure: 'lightsteel', use: 2, area: 265, builtYear: 2003, roof: 1, houseKind: 'detached', houseArea: 265 });
    expect(r.parts[0].adjustment.rate).toBe(1.2);   // 주거용은 Ⅱ 미적용, 슬래브 1.0 × 단독주택 264㎡ 이상 1.2
    expect(r.parts[0].perM2).toBe(257_000);
    expect(r.total).toBe(68_105_000);
  });
  it('라. 근린생활시설 (상속) → 25,186,700원', () => {
    const r = one('inherit', 2_177_000, { topFloors: 3, totalArea: 65.42 },
      { structure: 'rahmen', use: 41, area: 65.42, builtYear: 1996, roof: 1 });
    expect(r.parts[0].locIndex).toBe(114);
    expect(r.parts[0].perM2).toBe(385_000);
    expect(r.total).toBe(25_186_700);
  });
  it('마. 운동시설 (상속) → Ⅱ는 층수(0.9)·연면적(1.0) 중 높은 1.0, 1,155,687,680원', () => {
    const r = one('inherit', 1_123_000, { topFloors: 4, totalArea: 1289.83 },
      { structure: 'rc', use: 24, area: 1289.83, builtYear: 2015, roof: 1 });
    expect(r.parts[0].adjustment.rate).toBe(1);
    expect(r.parts[0].perM2).toBe(896_000);
    expect(r.total).toBe(1_155_687_680);
  });
  it('바. 동식물관련시설 (상속) → 조정률 0.72, 2,468,700원', () => {
    const r = one('inherit', 165_000, { topFloors: 1, totalArea: 137.15 },
      { structure: 'pipe', use: 59, area: 137.15, builtYear: 1995, roof: 2 });
    expect(r.parts[0].residual.rate).toBe(0.1);
    expect(r.parts[0].adjustment.rate).toBe(0.72);
    expect(r.parts[0].perM2).toBe(18_000);
    expect(r.total).toBe(2_468_700);
  });
  it('사. 판매시설 1962년 신축 (양도) → 잔가율 하한 0.1, 10,913,850원', () => {
    const r = one('transfer', 1_922_000, {}, { structure: 'cembrick', use: 11, area: 138.15, builtYear: 1962 });
    expect(r.parts[0].residual.rate).toBe(0.1);
    expect(r.parts[0].perM2).toBe(79_000);
    expect(r.total).toBe(10_913_850);
  });
  it('아. 공장 (상속) → 조정률 0.72, 11,500,000원', () => {
    const r = one('inherit', 1_810_900, { topFloors: 1, totalArea: 250 },
      { structure: 'cemblock', use: 48, area: 250, builtYear: 1987, roof: 2 });
    expect(r.parts[0].adjustment.rate).toBe(0.72);
    expect(r.parts[0].perM2).toBe(46_000);
    expect(r.total).toBe(11_500_000);
  });
});

describe('책 계산사례 — 3. 기타 계산 사례 (67~72쪽)', () => {
  it('가. 리모델링한 통나무조 단독주택 (상속) → 잔가율 0.5248, 767,000원/㎡, 262,314,000원', () => {
    const part = { structure: 'log', use: 2, area: 342, builtYear: 1996, houseKind: 'detached', houseArea: 342 };
    const plain = one('inherit', 152_000, {}, part);
    expect(plain.parts[0].adjustment.rate).toBe(1.4);
    expect(plain.parts[0].perM2).toBe(672_000);
    expect(plain.total).toBe(229_824_000);

    const re = one('inherit', 152_000, {}, { ...part, remodelYear: 2008 });
    expect(re.parts[0].residual.rate).toBe(0.5248);
    expect(re.parts[0].residual.remodel.surcharge).toBe(0.0648);
    expect(re.parts[0].perM2).toBe(767_000);
    expect(re.total).toBe(262_314_000);
  });
  it('리모델링 할증은 양도소득세에 적용하지 않는다', () => {
    const r = one('transfer', 152_000, {}, { structure: 'log', use: 2, area: 342, builtYear: 1996, remodelYear: 2008 });
    expect(r.parts[0].residual.rate).toBe(0.46);
  });
  it('나. 층별 구조가 다른 건물 (상속) → 676,200,000 + 84,500,000 = 760,700,000원', () => {
    const r = calcBuildingStandardPrice({
      purpose: 'inherit', landPrice: 560_000, topFloors: 2, totalArea: 3400,
      parts: [
        { structure: 'rc', use: 48, area: 2100, builtYear: 1998, roof: 2 },
        { structure: 'lightsteel', use: 48, area: 1300, builtYear: 1998, roof: 2 },
      ],
    });
    expect(r.parts[0].perM2).toBe(322_000);
    expect(r.parts[0].adjustment.rate).toBe(1);     // 철근콘크리트조(100) → 지붕 조정 없음
    expect(r.parts[1].adjustment.rate).toBe(0.8);
    expect(r.parts[1].perM2).toBe(65_000);
    expect(r.total).toBe(760_700_000);
  });
  it('다. 여러 필지의 부속토지 — 가중평균 공시지가 → 위치지수 114, 1~5층 3,552,000,000원', () => {
    const lots = [{ area: 1000, price: 2_500_000 }, { area: 2000, price: 3_000_000 }, { area: 3000, price: 1_500_000 }];
    expect(Math.round(weightedLandPrice(lots).avgPrice)).toBe(2_166_667);
    const r = calcBuildingStandardPrice({
      purpose: 'inherit', lots, topFloors: 5, totalArea: 8000,
      parts: [
        { structure: 'rc', use: 29, area: 6000, builtYear: 1997 },
        // 지하 주차장: 책은 Ⅱ를 1.00(10번)으로 두고 24번 0.60만 적용 → Ⅱ 직접 지정
        { structure: 'rc', use: 29, area: 2000, builtYear: 1997, adjII: 100, adjIV: [24] },
      ],
    });
    expect(r.location.index).toBe(114);
    expect(r.parts[0].adjustment.rate).toBe(1.1);
    expect(r.parts[0].perM2).toBe(592_000);
    expect(r.parts[0].value).toBe(3_552_000_000);
    expect(r.parts[1].perM2).toBe(323_000);
    expect(r.total).toBe(4_198_000_000);
  });
  it('라. 공시지가 변동으로 위치지수가 달라지는 경우 → 21,534,920원 / 21,880,400원', () => {
    const part = { structure: 'cembrick', use: 2, area: 115.16, builtYear: 1991, roof: 1, houseKind: 'detached', houseArea: 115.16 };
    const before = one('inherit', 2_430_000, {}, part);
    const after = one('inherit', 2_690_000, {}, part);
    expect(before.parts[0].perM2).toBe(187_000);
    expect(before.total).toBe(21_534_920);
    expect(after.parts[0].perM2).toBe(190_000);
    expect(after.total).toBe(21_880_400);
  });
  it('마. 주거·상업 복합건물 + 공용 부속시설 안분 → 187,640,000원', () => {
    const r = calcBuildingStandardPrice({
      purpose: 'inherit', landPrice: 2_500_000, topFloors: 3, totalArea: 390,
      parts: [
        { structure: 'rc', use: 41, area: 100, builtYear: 2000, adjIV: [20] },           // 1층 슈퍼: 0.9 × 1.2 = 1.08
        { structure: 'rc', use: 2, area: 200, builtYear: 2000 },                         // 2~3층 주택
        { structure: 'rc', use: 41, area: 30, builtYear: 2000, adjIV: [24] },            // 슈퍼 귀속 주차장·보일러실: 0.9 × 0.6
        { structure: 'rc', use: 2, area: 60, builtYear: 2000, adjIV: [24] },             // 주택 귀속: 0.6
      ],
    });
    expect(r.parts.map((p) => p.perM2)).toEqual([544_000, 530_000, 272_000, 318_000]);
    expect(r.parts[0].adjustment.rate).toBe(1.08);
    expect(r.parts[2].adjustment.rate).toBe(0.54);
    expect(r.total).toBe(187_640_000);
  });
  it('계산서 작성요령 예시 (83쪽) — 조정률 110·120 → 837,000원/㎡', () => {
    // 기준금액 860,000 · 구조 100 · 용도 90(무도학원) · 위치 100 · 잔가율 0.82(Ⅰ그룹 2016년)
    const t = one('transfer', 700_000, {}, { structure: 'rc', use: 18, area: 1, builtYear: 2016 });
    expect(t.parts[0].perM2).toBe(634_000);
    const i = one('inherit', 700_000, { topFloors: 12, totalArea: 800 },
      { structure: 'rc', use: 18, area: 1, builtYear: 2016, adjIV: [20] });
    expect(i.parts[0].adjustment.rate).toBe(1.32);
    expect(i.parts[0].perM2).toBe(837_000);
  });
});

describe('잔가율표 (37~38쪽)', () => {
  it('신축연도별 잔가율 — 표와 일치', () => {
    expect(residualRate(1, 2026).rate).toBe(1);
    expect(residualRate(1, 2025).rate).toBe(0.982);
    expect(residualRate(1, 1977).rate).toBe(0.118);
    expect(residualRate(1, 1976).rate).toBe(0.1);
    expect(residualRate(1, 1950).rate).toBe(0.1);
    expect(residualRate(2, 2025).rate).toBe(0.9775);
    expect(residualRate(2, 1987).rate).toBe(0.1225);
    expect(residualRate(2, 1986).rate).toBe(0.1);
    expect(residualRate(3, 1997).rate).toBe(0.13);
    expect(residualRate(3, 1996).rate).toBe(0.1);
    expect(residualRate(4, 2007).rate).toBe(0.145);
    expect(residualRate(4, 2006).rate).toBe(0.1);
  });
  it('리모델링: n − 0.3ⓝ > N 이면 최종잔존가치율', () => {
    expect(residualRate(4, 1990, { remodelYear: 1995 }).rate).toBe(0.1);
  });
});

describe('위치지수 (32쪽)', () => {
  it('구간 경계 — 이상/미만', () => {
    expect(locationIndex(19_999).index).toBe(78);
    expect(locationIndex(20_000).index).toBe(83);
    expect(locationIndex(999_999).index).toBe(102);
    expect(locationIndex(1_000_000).index).toBe(104);
    expect(locationIndex(1_200_000).index).toBe(106);
    expect(locationIndex(1_600_000).index).toBe(108);
    expect(locationIndex(2_000_000).index).toBe(114);
    expect(locationIndex(79_999_999).index).toBe(179);
    expect(locationIndex(80_000_000)).toMatchObject({ no: 45, index: 182 });
  });
  it('공시지가 산정 곤란(수상가옥 등) → 위치지수 100', () => {
    const r = calcBuildingStandardPrice({ purpose: 'transfer', noLandPrice: true,
      parts: [{ structure: 'rc', use: 2, area: 10, builtYear: 2026 }] });
    expect(r.location.index).toBe(100);
    expect(r.parts[0].perM2).toBe(860_000);
  });
});

describe('조정률 규칙 (39~44쪽)', () => {
  const rc = findStructure('rc');
  it('아파트는 최고층수만 적용 (연면적·지능형 미적용)', () => {
    const a = adjustmentRate({ structure: rc, use: findUse(1), topFloors: 25, totalArea: 60000, ibs: 15 });
    expect(a.items.map((i) => i.no)).toEqual([8]);
    expect(a.rate).toBe(1.3);
  });
  it('아파트 외 주거용은 Ⅱ 미적용', () => {
    expect(adjustmentRate({ structure: rc, use: findUse(2), topFloors: 25, totalArea: 60000 }).rate).toBe(1);
  });
  it('통나무조는 Ⅱ 적용 제외', () => {
    expect(adjustmentRate({ structure: findStructure('log'), use: findUse(41), topFloors: 2, totalArea: 100 }).rate).toBe(1);
  });
  it('공동주택 전유면적 149㎡·215㎡ 기준', () => {
    const f = (ha) => adjustmentRate({ structure: rc, use: findUse(2), houseKind: 'multi', houseArea: ha }).rate;
    expect(f(148.9)).toBe(1);
    expect(f(149)).toBe(1.2);
    expect(f(215)).toBe(1.4);
  });
  it('Ⅳ는 가장 낮은 지수, Ⅶ도 가장 낮은 지수 하나 — 구분끼리는 곱한다', () => {
    const a = adjustmentRate({ structure: rc, use: findUse(41), adjII: 'none', adjIV: [20, 24], adjVI: 29, adjVII: [31, 33] });
    expect(a.items.map((i) => i.no)).toEqual([24, 29, 33]);
    expect(a.rate).toBe(0.252);   // 0.6 × 0.7 × 0.6
  });
  it('철거대상 미사용 건물 → 0', () => {
    expect(adjustmentRate({ structure: rc, use: findUse(41), adjII: 'none', adjVII: [36] }).rate).toBe(0);
  });
  it('훼손·멸실 — 정상 사용 면적비율을 조정률로', () => {
    expect(adjustmentRate({ structure: rc, use: findUse(41), adjII: 'none', adjVII: [37], damageRatio: 45 }).rate).toBe(0.45);
  });
  it('주택에 「상가의 1층」을 고르면 경고', () => {
    expect(adjustmentRate({ structure: rc, use: findUse(2), adjIV: [20] }).warnings.length).toBe(1);
  });
});

describe('기계식주차전용빌딩 (15쪽 61번)', () => {
  it('6,000,000원 × 잔가율(30년) × 주차대수', () => {
    const r = calcMechanicalParking({ builtYear: 2016, slots: 50 });
    expect(r.residual.rate).toBe(0.7);
    expect(r.value).toBe(210_000_000);
  });
});

describe('표 무결성', () => {
  it('용도번호 1~60 이 빠짐없이 있다', () => {
    const nos = BSP_USES.map((u) => u.no).filter((n) => n > 0);
    expect(nos).toEqual(Array.from({ length: 60 }, (_, i) => i + 1));
  });
  it('구조 key 중복 없음', () => {
    expect(new Set(BSP_STRUCTURES.map((s) => s.key)).size).toBe(BSP_STRUCTURES.length);
  });
});
