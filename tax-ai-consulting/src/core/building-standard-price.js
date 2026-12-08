/**
 * 건물 기준시가 계산 모듈 — 국세청 고시 제2025-39호 (2026.1.1. 시행)
 *
 * 근거: 국세청 「2026년 건물 기준시가 계산방법 해설」(2026.2) — 아래 주석의 "책 N쪽"은 이 책자의 쪽수.
 *   소득세법 §99①1호 나목 (양도소득세) · 상속세 및 증여세법 §61①2호 (상속세·증여세)
 *
 * 기본 산식 (책 4~5쪽)
 *   기준시가   = ㎡당 금액 × 평가대상 건물 면적(㎡)
 *   ㎡당 금액 = 건물신축가격기준액 × 구조지수 × 용도지수 × 위치지수 × 경과연수별잔가율
 *               × 개별건물의 특성에 따른 조정률   ← 조정률은 상속·증여에만 적용
 *   ㎡당 금액은 1,000원 미만 버림.
 *
 * 적용 대상: 토지·건물 가액을 일괄 고시한 개별주택·공동주택·상업용건물·오피스텔을 "제외한" 일반건축물.
 *
 * ※ 책 본문 표의 오타 2건은 「주요조정내역」(책 머리)과 계산사례(책 54·58쪽)에 맞춰 바로잡았다.
 *     - 구조지수 2번 목구조: 본문 표 120 → 115 (2026년 하향조정)
 *     - 위치지수 18번 160만~200만원: 본문 표 118 → 108 (2026년 하향조정)
 *
 * 과거 연도(2009~2025년) 고시
 *   같은 책 참고자료(책 86~285쪽)의 표를 building-standard-price-data.js 에 옮겨 두었다.
 *   모든 계산 함수는 year(고시 적용 연도 = 양도·취득·상속·증여일이 속하는 연도)를 받으며, 생략하면 2026년이다.
 *   연도마다 달라지는 것: 기준액 · 구조/용도/위치지수 · 내용연수 그룹과 최종잔존가치율 · 조정률 표 · 기계식주차 기준.
 */

import { BSP_HISTORY } from './building-standard-price-data.js';

export const BSP_YEAR = 2026;                 // 고시 적용 연도 (2026.1.1.~12.31. 양도·상속·증여분)
export const BSP_BASE_PRICE = 860_000;        // ㎡당 건물신축가격기준액 (책 5쪽)
export const BSP_FINAL_RESIDUAL = 0.1;        // 최종잔존가치율 10%
export const BSP_MECH_PARKING_UNIT = 6_000_000; // 기계식주차전용빌딩: 주차 1대당 기준액 (책 15쪽 61번)

/** 내용연수 그룹 (책 34쪽) — 정액법, 최종잔존가치율 10% */
export const BSP_GROUPS = {
  1: { label: 'Ⅰ그룹', life: 50, rate: 0.018, final: 0.1 },
  2: { label: 'Ⅱ그룹', life: 40, rate: 0.0225, final: 0.1 },
  3: { label: 'Ⅲ그룹', life: 30, rate: 0.03, final: 0.1 },
  4: { label: 'Ⅳ그룹', life: 20, rate: 0.045, final: 0.1 },
};

/** 2009~2015년 고시의 내용연수 그룹 — Ⅰ·Ⅱ그룹의 최종잔존가치율이 20% 였다 (2016년부터 10%) */
const GROUPS_UNTIL_2015 = {
  1: { label: 'Ⅰ그룹', life: 50, rate: 0.016, final: 0.2 },
  2: { label: 'Ⅱ그룹', life: 40, rate: 0.02, final: 0.2 },
  3: { label: 'Ⅲ그룹', life: 30, rate: 0.03, final: 0.1 },
  4: { label: 'Ⅳ그룹', life: 20, rate: 0.045, final: 0.1 },
};

/**
 * 구조지수 (책 6쪽) + 내용연수 그룹 (책 34쪽)
 * no: 구조지수표 번호, index: 지수, group: 내용연수 그룹
 */
export const BSP_STRUCTURES = [
  { key: 'log',        no: 1,  name: '통나무조',                         index: 135, group: 1 },
  { key: 'woodframe',  no: 2,  name: '목구조 (한옥구조 포함)',           index: 115, group: 1 },
  { key: 'src',        no: 3,  name: '철골(철골철근)콘크리트조',         index: 110, group: 1 },
  { key: 'rc',         no: 4,  name: '철근콘크리트조',                   index: 100, group: 1 },
  { key: 'stone',      no: 4,  name: '석조',                             index: 100, group: 1 },
  { key: 'pc',         no: 4,  name: '프리캐스트 콘크리트조',            index: 100, group: 1 },
  { key: 'rahmen',     no: 4,  name: '라멘조',                           index: 100, group: 1 },
  { key: 'wood',       no: 4,  name: '목조',                             index: 100, group: 2 },
  { key: 'alc',        no: 4,  name: 'ALC조',                            index: 100, group: 2 },
  { key: 'steelhouse', no: 4,  name: '스틸하우스조',                     index: 100, group: 2 },
  { key: 'brick',      no: 5,  name: '연와조',                           index: 95,  group: 2 },
  { key: 'steel',      no: 5,  name: '철골조',                           index: 95,  group: 2 },
  { key: 'reinfconc',  no: 5,  name: '보강콘크리트조',                   index: 95,  group: 2 },
  { key: 'reinfblock', no: 5,  name: '보강블록조',                       index: 95,  group: 2 },
  { key: 'cembrick',   no: 6,  name: '시멘트벽돌조',                     index: 90,  group: 2 },
  { key: 'wirepanel',  no: 6,  name: '와이어패널조',                     index: 90,  group: 2 },
  { key: 'loess',      no: 6,  name: '황토조',                           index: 90,  group: 3 },
  { key: 'cemblock',   no: 6,  name: '시멘트블록조',                     index: 90,  group: 3 },
  { key: 'steeleps',   no: 7,  name: '철골조 중 조립식패널 (EPS패널에 한함 · 납세자 입증)', index: 85, group: 2 },
  { key: 'panel',      no: 8,  name: '조립식패널조',                     index: 80,  group: 3 },
  { key: 'lightsteel', no: 9,  name: '경량철골조',                       index: 79,  group: 3 },
  { key: 'limebrick',  no: 10, name: '석회 및 흙벽돌조',                 index: 60,  group: 3 },
  { key: 'mudwall',    no: 10, name: '돌담 및 토담조',                   index: 60,  group: 3 },
  { key: 'pipe',       no: 11, name: '철파이프조',                       index: 59,  group: 4 },
  { key: 'container',  no: 11, name: '컨테이너건물',                     index: 59,  group: 4 },
  // 어느 구조로도 분류하기 곤란: 구조지수 100 (책 5쪽 6.가), 잔가율은 Ⅲ그룹 (책 36쪽 (6))
  { key: 'etc',        no: 0,  name: '기타 — 어느 구조로도 분류 곤란',   index: 100, group: 3 },
];

/**
 * 용도지수 (책 11~15쪽) — no: 용도번호, cat: 용도 구분, name: 대상 건물(요약), index: 지수
 */
export const BSP_USES = [
  { no: 1,  cat: '주거시설', index: 110, name: '아파트' },
  { no: 2,  cat: '주거시설', index: 100, name: '단독주택·다중·다가구·연립·다세대·기숙사·도시형 생활주택 등 기타 주거용건물' },
  { no: 3,  cat: '숙박시설', index: 140, name: '관광호텔 (5성급·4성급)' },
  { no: 4,  cat: '숙박시설', index: 130, name: '호텔·관광호텔(3성급 이하)·가족호텔·호스텔·휴양콘도·펜션·생활숙박시설' },
  { no: 5,  cat: '숙박시설', index: 120, name: '외국인관광 도시민박(홈스테이·게스트하우스)·한옥체험시설' },
  { no: 6,  cat: '숙박시설', index: 112, name: '여관 (모텔 포함)' },
  { no: 7,  cat: '숙박시설', index: 105, name: '다중생활시설 (제2종 근린생활시설 제외)' },
  { no: 8,  cat: '숙박시설', index: 100, name: '여인숙' },
  { no: 9,  cat: '판매시설', index: 135, name: '백화점' },
  { no: 10, cat: '판매시설', index: 125, name: '대형점(매장 3,000㎡ 이상 대형마트·전문점)·쇼핑센터·복합쇼핑몰·기타 대규모점포' },
  { no: 11, cat: '판매시설', index: 95,  name: '일반상점(바닥면적 1,000㎡ 이상~3,000㎡ 미만)·기타 판매 및 영업시설' },
  { no: 12, cat: '판매시설', index: 85,  name: '도매시장(매장 3,000㎡ 이상)·전통(재래)시장·농수축화훼공판장·경매장' },
  { no: 13, cat: '운수시설', index: 120, name: '여객자동차터미널·철도시설·공항시설·항만시설' },
  { no: 14, cat: '위락시설', index: 140, name: '무도장' },
  { no: 15, cat: '위락시설', index: 130, name: '유흥주점 및 이와 유사한 것·카지노영업소' },
  { no: 16, cat: '위락시설', index: 120, name: '테마파크업의 시설 기타 이와 유사한 것' },
  { no: 17, cat: '위락시설', index: 115, name: '단란주점 (풍속영업시설 해당분 제외)' },
  { no: 18, cat: '위락시설', index: 90,  name: '무도학원' },
  { no: 19, cat: '문화 및 집회시설', index: 130, name: '집회장 (경마·경륜·경정 장외발매소 및 전화투표소)' },
  { no: 20, cat: '문화 및 집회시설', index: 115, name: '예식장·공연장(극장·영화관 등)·집회장(공회당·회의장 등)' },
  { no: 21, cat: '문화 및 집회시설', index: 110, name: '동물원·식물원·수족관·전시장(박물관·미술관 등)' },
  { no: 22, cat: '문화 및 집회시설', index: 105, name: '관람장 (경마장·경륜장·관람석 1,000㎡ 이상 체육관·운동장)' },
  { no: 23, cat: '종교시설', index: 100, name: '교회·성당·사찰 등 종교집회장 (제2종 근린생활시설 제외)' },
  { no: 24, cat: '운동시설', index: 125, name: '골프장·스키장·자동차경주장·승마장·수영장·볼링장·스케이트장·종합체육시설업' },
  { no: 25, cat: '운동시설', index: 105, name: '그 밖의 체육시설 (용도번호 24 제외)' },
  { no: 26, cat: '의료시설', index: 125, name: '종합병원' },
  { no: 27, cat: '의료시설', index: 110, name: '일반병원·치과병원·한방병원·정신병원·요양병원·격리병원' },
  { no: 28, cat: '업무시설', index: 135, name: '오피스텔 (주거용·사무용)' },
  { no: 29, cat: '업무시설', index: 115, name: '사무소·금융업소·출판사·신문사 등 (제2종 근린생활시설 제외)' },
  { no: 30, cat: '방송통신시설', index: 110, name: '방송국·촬영소·전신전화국·통신용시설' },
  { no: 31, cat: '관광휴게시설', index: 110, name: '야외음악당·야외극장·어린이회관·관망탑·휴게소·공원/유원지/관광지 부수시설' },
  { no: 32, cat: '교육연구시설', index: 107, name: '학원·교습소 (제2종 근린생활시설 제외)' },
  { no: 33, cat: '교육연구시설', index: 102, name: '학교·교육원(연수원)·직업훈련소·연구소·도서관 (제2종 근린생활시설 제외)' },
  { no: 34, cat: '노유자시설', index: 109, name: '아동관련시설·노인복지시설·기타 사회복지시설 및 근로복지시설' },
  { no: 35, cat: '노유자시설', index: 85,  name: '고아원·노인주거복지시설(양로원 등)·경로당' },
  { no: 36, cat: '수련시설', index: 110, name: '청소년수련관·수련원·유스호스텔·청소년야영장 등' },
  { no: 37, cat: '근린생활시설', index: 130, name: '목욕장 — 바닥면적 합계 3,000㎡ 이상' },
  { no: 38, cat: '근린생활시설', index: 115, name: '목욕장 — 바닥면적 합계 1,000㎡ 이상~3,000㎡ 미만' },
  { no: 39, cat: '근린생활시설', index: 110, name: '목욕장 — 바닥면적 합계 1,000㎡ 미만' },
  { no: 40, cat: '근린생활시설', index: 105, name: '풍속영업시설 (단란주점 150㎡ 미만·게임제공업·노래연습장·안마시술소 등)' },
  { no: 41, cat: '근린생활시설', index: 95,  name: '제1종·제2종 근린생활시설 (소매점·음식점·의원·사무소 500㎡ 미만·학원 500㎡ 미만 등)' },
  { no: 42, cat: '묘지관련시설', index: 130, name: '화장시설·봉안당·묘지와 자연장지에 부수되는 건축물' },
  { no: 43, cat: '묘지관련시설', index: 105, name: '동물화장시설·동물건조장 시설·동물 전용 납골시설' },
  { no: 44, cat: '장례식장', index: 115, name: '장례식장 (종합병원 부속 장례식장 포함)' },
  { no: 45, cat: '장례식장', index: 105, name: '동물 전용 장례식장' },
  { no: 46, cat: '공장', index: 115, name: '지식산업센터 (아파트형공장)' },
  { no: 47, cat: '공장', index: 100, name: '냉동공장·반도체 및 평면디스플레이 공장' },
  { no: 48, cat: '공장', index: 78,  name: '그 밖의 공장 (물품의 제조·가공·수리용 건축물)' },
  { no: 49, cat: '발전시설', index: 300, name: '원자력 발전시설' },
  { no: 50, cat: '발전시설', index: 90,  name: '발전소 (제1종 근린생활시설 제외)' },
  { no: 51, cat: '창고시설', index: 105, name: '냉동창고·냉장창고' },
  { no: 52, cat: '창고시설', index: 75,  name: '냉동·냉장창고 외의 창고·하역장·물류터미널·집배송시설' },
  { no: 53, cat: '위험물저장 및 처리시설', index: 90, name: '주유소·석유판매소·가스충전소·위험물저장소 등 (주유소 캐노피 포함)' },
  { no: 54, cat: '자원순환관련시설', index: 80, name: '하수 등 처리시설·고물상·폐기물재활용/처분/감량화시설' },
  { no: 55, cat: '자동차관련시설', index: 75, name: '자동차매매장·운전학원·정비학원' },
  { no: 56, cat: '자동차관련시설', index: 67, name: '세차장·폐차장·검사장·정비공장·차고 및 주기장' },
  { no: 57, cat: '자동차관련시설', index: 60, name: '주차장(자주식 주차전용빌딩 포함)·전기자동차 충전소' },
  { no: 58, cat: '동·식물관련시설', index: 70, name: '가축용운동시설·인공수정센터·관리사·동물검역소·실험동물사육시설·경주용마사' },
  { no: 59, cat: '동·식물관련시설', index: 55, name: '축사·가축시설·도축장·도계장·작물재배사·종묘배양시설' },
  { no: 60, cat: '동·식물관련시설', index: 50, name: '화초 및 분재 등의 온실·기타 식물관련시설' },
  // 어느 용도로도 분류하기 곤란한 특수 용도: 용도지수 100 (책 16쪽 다.(2))
  { no: 0,  cat: '기타', index: 100, name: '기타 — 어느 용도로도 분류 곤란' },
];

/**
 * 위치지수 (책 32쪽) — [㎡당 개별공시지가 하한(이상), 지수]. 번호는 배열 순서 + 1.
 */
export const BSP_LOCATION = [
  [0, 78], [20_000, 83], [30_000, 85], [50_000, 86], [70_000, 87], [100_000, 88], [130_000, 89],
  [150_000, 90], [180_000, 91], [200_000, 92], [300_000, 93], [350_000, 94], [500_000, 97],
  [650_000, 100], [800_000, 102], [1_000_000, 104], [1_200_000, 106], [1_600_000, 108],
  [2_000_000, 114], [2_500_000, 116], [3_000_000, 118], [3_500_000, 120], [4_000_000, 122],
  [4_500_000, 124], [5_000_000, 126], [5_500_000, 128], [6_000_000, 130], [7_000_000, 132],
  [8_000_000, 134], [9_000_000, 137], [10_000_000, 140], [15_000_000, 143], [20_000_000, 146],
  [25_000_000, 149], [30_000_000, 152], [35_000_000, 155], [40_000_000, 158], [45_000_000, 161],
  [50_000_000, 164], [55_000_000, 167], [60_000_000, 170], [65_000_000, 173], [70_000_000, 176],
  [75_000_000, 179], [80_000_000, 182],
];

/** 개별건물의 특성에 따른 조정률 (책 39~40쪽) — 번호: { 구분, 지수, 이름 } */
export const BSP_ADJ = {
  1:  { sec: 'Ⅰ', index: 100, name: '지붕 — 슬래브·기와·아스팔트슁글·동판·징크 등' },
  2:  { sec: 'Ⅰ', index: 80,  name: '지붕 — 패널(칼라아연도강판 포함)·유리(폴리카보네이트·FRP)·슬레이트' },
  3:  { sec: 'Ⅰ', index: 60,  name: '지붕 — 함석·자연석·천막·초가·썬라이트·너와 등' },
  4:  { sec: 'Ⅱ', index: 90,  name: '최고층수 5층 이하' },
  5:  { sec: 'Ⅱ', index: 100, name: '최고층수 6층 이상~10층 이하' },
  6:  { sec: 'Ⅱ', index: 110, name: '최고층수 11층 이상~15층 이하' },
  7:  { sec: 'Ⅱ', index: 120, name: '최고층수 16층 이상~20층 이하' },
  8:  { sec: 'Ⅱ', index: 130, name: '최고층수 21층 이상' },
  9:  { sec: 'Ⅱ', index: 90,  name: '연면적 1천㎡ 미만' },
  10: { sec: 'Ⅱ', index: 100, name: '연면적 1천㎡ 이상~5천㎡ 미만' },
  11: { sec: 'Ⅱ', index: 110, name: '연면적 5천㎡ 이상~1만㎡ 미만' },
  12: { sec: 'Ⅱ', index: 120, name: '연면적 1만㎡ 이상~5만㎡ 미만' },
  13: { sec: 'Ⅱ', index: 130, name: '연면적 5만㎡ 이상' },
  14: { sec: 'Ⅱ', index: 110, name: '지능형 건축물 인증 3등급·4등급' },
  15: { sec: 'Ⅱ', index: 120, name: '지능형 건축물 인증 1등급·2등급' },
  16: { sec: 'Ⅲ', index: 120, name: '단독주택 연면적 264㎡ 이상~331㎡ 미만' },
  17: { sec: 'Ⅲ', index: 140, name: '단독주택 연면적 331㎡ 이상' },
  18: { sec: 'Ⅲ', index: 120, name: '공동주택 전유면적 149㎡ 이상~215㎡ 미만' },
  19: { sec: 'Ⅲ', index: 140, name: '공동주택 전유면적 215㎡ 이상' },
  20: { sec: 'Ⅳ', index: 120, name: '상가의 1층' },
  21: { sec: 'Ⅳ', index: 105, name: '상가의 2층' },
  22: { sec: 'Ⅳ', index: 80,  name: '최고층수 5층 이하 건물의 지하 1층' },
  23: { sec: 'Ⅳ', index: 70,  name: '최고층수 5층 이하 건물의 지하 2층 이상' },
  24: { sec: 'Ⅳ', index: 60,  name: '건물 부속(지하 포함) 주차장·기계실·보일러실·대피소·옥탑·물탱크실' },
  25: { sec: 'Ⅳ', index: 60,  name: '주택 간이부속건물 (창고·화장실·세면장 등)' },
  26: { sec: 'Ⅴ', index: 110, name: '일부 개축 — 1회 개축' },
  27: { sec: 'Ⅴ', index: 120, name: '일부 개축 — 2회 이상 개축' },
  28: { sec: 'Ⅵ', index: 80,  name: '무벽면적비율 1/4 초과~2/4 미만' },
  29: { sec: 'Ⅵ', index: 70,  name: '무벽면적비율 2/4 이상~3/4 미만' },
  30: { sec: 'Ⅵ', index: 60,  name: '무벽면적비율 3/4 이상' },
  31: { sec: 'Ⅶ', index: 90,  name: '구조안전진단 B급 (보조부재 경미결함)' },
  32: { sec: 'Ⅶ', index: 80,  name: '구조안전진단 C급 (보조부재 손상)' },
  33: { sec: 'Ⅶ', index: 60,  name: '구조안전진단 D급 (주요부재 손상)' },
  34: { sec: 'Ⅶ', index: 30,  name: '구조안전진단 E급 (주요부재 심각한 결함)' },
  35: { sec: 'Ⅶ', index: 30,  name: '법령에 의한 철거대상 건물 — 사용하는 경우' },
  36: { sec: 'Ⅶ', index: 0,   name: '법령에 의한 철거대상 건물 — 사용하지 않는 경우' },
  37: { sec: 'Ⅶ', index: null, name: '화재·지진 등으로 일부 훼손·멸실 — 정상 사용 면적비율' },
};

/**
 * 조정률 Ⅳ의 「상가의 1층·2층」을 적용할 수 있는 용도 구분 (책 44쪽 다.(5))
 * 2026년 용도번호로는 3~22, 24~29, 37~41번. 연도마다 번호가 달라 용도 구분 이름으로 판정한다.
 */
const SHOP_FLOOR_CATS = ['숙박시설', '판매시설', '운수시설', '위락시설', '문화 및 집회시설', '운동시설', '의료시설', '업무시설', '근린생활시설'];
const isShopFloorUse = (use) => SHOP_FLOOR_CATS.some((c) => use.cat.startsWith(c));
const isResidential = (use) => use.cat === '주거시설';     // 주거용 건물 (2014년부터 1·2번, 2013년까지 1~3번)
const isApartment = (use) => use.no === 1;                 // 모든 연도에서 용도번호 1 = 아파트

const round = (x, digits) => { const m = 10 ** digits; return Math.round(x * m) / m; };

// ─────────────────────────────────────────────────────────────────────────────
// 연도별 조정률 표 체계
//   table    번호 → { 구분, 지수, 이름 }   (번호는 그 해 고시 표의 번호)
//   roof     Ⅰ 지붕재료 번호들
//   floors   Ⅱ 최고층수: [이 층수 이하, 번호]     area: Ⅱ 연면적: [이 면적 미만, 번호]
//   ibs      Ⅱ 지능형(인텔리전트) 건축물 번호들
//   detached Ⅲ 단독주택 [264㎡ 이상, 331㎡ 이상]   multi: Ⅲ 공동주택 [149㎡ 이상, 215㎡ 이상]
//   hitech   Ⅲ 첨단기능아파트 번호 (2009~2014년만)
//   iv·shop  Ⅳ 번호들 · 그중 「상가의 1·2층」     v: Ⅴ 개축     vi: Ⅵ 무벽     vii: Ⅶ     damage: 훼손 비율 번호
// ─────────────────────────────────────────────────────────────────────────────
const ROOF_SIMPLE = {
  1: { sec: 'Ⅰ', index: 100, name: '지붕 — 슬래브·기와·토기와·시멘트기와·기타 신소재' },
  2: { sec: 'Ⅰ', index: 80,  name: '지붕 — 패널·유리·슬레이트' },
  3: { sec: 'Ⅰ', index: 60,  name: '지붕 — 함석·자연석·천막 기타 이와 유사한 것' },
};
// 2015~2022년: 동판·구리가 60 등급이었다 (2023년부터 100 등급 + 징크 추가)
const ROOF_2015_2022 = {
  1: { sec: 'Ⅰ', index: 100, name: '지붕 — 슬래브·기와·아스팔트슁글·동슁글·천연슬레이트·기타 신소재' },
  2: BSP_ADJ[2],
  3: { sec: 'Ⅰ', index: 60,  name: '지붕 — 함석·자연석·천막·초가·썬라이트·너와·동판·구리 등' },
};
// Ⅱ 최고층수·연면적 — 2009~2015년 구간 (번호 4~10 공통)
const ADJ_II_UNTIL_2015 = {
  4:  { sec: 'Ⅱ', index: 90,  name: '최고층수 5층 이하' },
  5:  { sec: 'Ⅱ', index: 100, name: '최고층수 6층 이상~15층 이하' },
  6:  { sec: 'Ⅱ', index: 110, name: '최고층수 16층 이상~24층 이하' },
  7:  { sec: 'Ⅱ', index: 120, name: '최고층수 25층 이상' },
  8:  { sec: 'Ⅱ', index: 90,  name: '연면적 1천㎡ 미만' },
  9:  { sec: 'Ⅱ', index: 100, name: '연면적 1천㎡ 이상~3천㎡ 미만' },
  10: { sec: 'Ⅱ', index: 110, name: '연면적 3천㎡ 이상' },
};
const FLOORS_UNTIL_2015 = [[5, 4], [15, 5], [24, 6], [Infinity, 7]];
const AREA_UNTIL_2015 = [[1000, 8], [3000, 9], [Infinity, 10]];

/** Ⅲ~Ⅶ 은 번호만 밀리고 내용이 거의 같아, 시작 번호와 달라지는 값만 받아 표를 만든다 */
function tailTable(start, o) {
  const t = {};
  let n = start;
  const put = (sec, index, name) => { t[n] = { sec, index, name }; n += 1; return n - 1; };
  const m = {};
  const detachedNote = o.detachedExcludesMulti ? ' (다중·다가구 제외)' : '';
  m.detached = [put('Ⅲ', 120, `단독주택${detachedNote} 연면적 264㎡ 이상~331㎡ 미만`), put('Ⅲ', 140, `단독주택${detachedNote} 연면적 331㎡ 이상`)];
  m.multi = [put('Ⅲ', 120, '공동주택 전유면적 149㎡ 이상~215㎡ 미만'), put('Ⅲ', 140, '공동주택 전유면적 215㎡ 이상')];
  m.hitech = o.hitech ? put('Ⅲ', o.hitech, '첨단기능아파트') : null;
  m.shop = [put('Ⅳ', 120, '상가의 1층')];
  m.iv = [m.shop[0],
    put('Ⅳ', 80, '최고층수 5층 이하 건물의 지하 1층'),
    put('Ⅳ', 70, '최고층수 5층 이하 건물의 지하 2층 이상'),
    put('Ⅳ', 60, '건물 부속(지하 포함) 주차장·기계실·보일러실·대피소·옥탑·물탱크실'),
    put('Ⅳ', 60, '주택 간이부속건물 (창고·화장실·세면장 등)')];
  const vName = o.partialRebuild ? '일부 개축' : '멸실 외 개축';
  m.v = [put('Ⅴ', 110, `${vName} — 1회 개축`), put('Ⅴ', 120, `${vName} — 2회 이상 개축`)];
  m.vi = [put('Ⅵ', 80, '무벽면적비율 1/4 초과~2/4 미만'), put('Ⅵ', 70, '무벽면적비율 2/4 이상~3/4 미만'), put('Ⅵ', 60, '무벽면적비율 3/4 이상')];
  m.vii = o.grades.map(([g, index, desc]) => put('Ⅶ', index, `구조안전진단 ${g}급 (${desc})`));
  if (o.skipBeforeDemolition) n += 1;      // 2015년 고시 표는 31번을 건너뛴다
  m.vii.push(put('Ⅶ', 30, '법령에 의한 철거대상 건물 — 사용하는 경우'));
  m.vii.push(put('Ⅶ', 0, '법령에 의한 철거대상 건물 — 사용하지 않는 경우'));
  m.damage = put('Ⅶ', null, '화재·지진 등으로 일부 훼손·멸실 — 정상 사용 면적비율');
  m.vii.push(m.damage);
  return { table: t, ...m };
}

const GRADES_UNTIL_2014 = [['C', 90, '보조부재 손상'], ['D', 70, '주요부재 손상'], ['E', 30, '심각한 노후화']];
const GRADES_2015 = [['B', 90, '보조부재 경미결함'], ['C', 80, '보조부재 손상'], ['D', 60, '주요부재 손상'], ['E', 30, '주요부재 심각한 결함']];

function oldScheme(key, ibsTable, tailStart, tailOpts) {
  const tail = tailTable(tailStart, tailOpts);
  return {
    key, ...tail,
    table: { ...ROOF_SIMPLE, ...ADJ_II_UNTIL_2015, ...ibsTable, ...tail.table },
    roof: [1, 2, 3], floors: FLOORS_UNTIL_2015, area: AREA_UNTIL_2015, ibs: Object.keys(ibsTable).map(Number),
  };
}

const SCHEME_D = {     // 2016~2026년 (번호 1~37)
  key: 'D', table: BSP_ADJ, roof: [1, 2, 3],
  floors: [[5, 4], [10, 5], [15, 6], [20, 7], [Infinity, 8]],
  area: [[1000, 9], [5000, 10], [10000, 11], [50000, 12], [Infinity, 13]],
  ibs: [14, 15], detached: [16, 17], multi: [18, 19], hitech: null,
  iv: [20, 21, 22, 23, 24, 25], shop: [20, 21], v: [26, 27], vi: [28, 29, 30], vii: [31, 32, 33, 34, 35, 36, 37], damage: 37,
};
const ADJ_SCHEMES = {
  // 2009년: 인텔리전트빌딩 140 · 첨단기능아파트 140 (번호 1~32)
  A: oldScheme('A', { 11: { sec: 'Ⅱ', index: 140, name: '인텔리전트 시스템 빌딩' } }, 12,
    { detachedExcludesMulti: true, hitech: 140, grades: GRADES_UNTIL_2014 }),
  // 2010~2014년: 빌딩관리요소 4가지 105 / 5가지 이상 110 · 첨단기능아파트 110 (번호 1~33)
  B: oldScheme('B', {
    11: { sec: 'Ⅱ', index: 105, name: '인텔리전트 시스템 빌딩 — 빌딩관리요소 4가지' },
    12: { sec: 'Ⅱ', index: 110, name: '인텔리전트 시스템 빌딩 — 빌딩관리요소 5가지 이상' },
  }, 13, { detachedExcludesMulti: true, hitech: 110, grades: GRADES_UNTIL_2014 }),
  // 2015년: 지능형 건축물 인증 · 구조안전진단 B급 신설 (번호 1~34, 31번 없음)
  C: oldScheme('C', {
    11: { sec: 'Ⅱ', index: 110, name: '지능형 건축물 인증 3등급·4등급' },
    12: { sec: 'Ⅱ', index: 120, name: '지능형 건축물 인증 1등급·2등급' },
  }, 13, { partialRebuild: true, grades: GRADES_2015, skipBeforeDemolition: true }),
  D: SCHEME_D,
};
ADJ_SCHEMES.C.table = { ...ADJ_SCHEMES.C.table, ...ROOF_2015_2022 };
const SCHEME_D_UNTIL_2022 = { ...SCHEME_D, table: { ...BSP_ADJ, ...ROOF_2015_2022 } };

// ─────────────────────────────────────────────────────────────────────────────
// 연도별 고시 묶음
// ─────────────────────────────────────────────────────────────────────────────
/** 계산할 수 있는 고시 적용 연도 (최신순) */
export const BSP_YEARS = [BSP_YEAR, ...Object.keys(BSP_HISTORY).map(Number).sort((a, b) => b - a)];

const STRUCT_NAME = Object.fromEntries(BSP_STRUCTURES.map((s) => [s.key, s.name]));
STRUCT_NAME.steelpanel = '철골조 중 조립식패널';                       // 2009~2015년 고시 (2016년부터 EPS패널 한정)
const STRUCT_NAME_PAST = { steeleps: '철골조 중 조립식패널 (EPS패널에 한함)' };
const GROUP_FROM_2016 = Object.fromEntries(BSP_STRUCTURES.map((s) => [s.key, s.group]));
// 2009~2015년 고시의 구조별 그룹 (각 연도 「6. 경과연수별 잔가율의 적용」 가.)
const GROUP_UNTIL_2015 = {
  log: 1, src: 1,
  rc: 2, stone: 2, pc: 2, woodframe: 2, rahmen: 2,
  brick: 3, reinfconc: 3, cembrick: 3, steel: 3, steelhouse: 3, loess: 3, wood: 3, reinfblock: 3, alc: 3, wirepanel: 3, steelpanel: 3,
  cemblock: 4, lightsteel: 4, pipe: 4, limebrick: 4, mudwall: 4, panel: 4, container: 4,
  etc: 3,
};

const LAW_COMMON = [
  '소득세법 §99①1호 나목 (양도소득세 — 건물 기준시가)',
  '상속세 및 증여세법 §61①2호 (상속세·증여세 — 건물 평가)',
];
const noticeCache = new Map();

/**
 * 그 해 고시 한 벌을 돌려준다.
 * @param {number} [year=2026] 고시 적용 연도 (그 해 1.1.~12.31. 양도·취득·상속·증여분)
 * @returns {{ year, basePrice, groups, structures, uses, location, scheme, mech: {unit:number, group:number}, lawRef: string[] }}
 */
export function getNotice(year = BSP_YEAR) {
  const y = Number(year);
  if (noticeCache.has(y)) return noticeCache.get(y);
  let n;
  if (y === BSP_YEAR) {
    n = {
      year: y, basePrice: BSP_BASE_PRICE, groups: BSP_GROUPS, structures: BSP_STRUCTURES, uses: BSP_USES,
      location: BSP_LOCATION, scheme: SCHEME_D, mech: { unit: BSP_MECH_PARKING_UNIT, group: 3 },
      lawRef: [...LAW_COMMON,
        '국세청 고시 제2025-39호 「2026.1.1. 시행 건물 기준시가」 (2025.12.31. 고시)',
        '국세청 「2026년 건물 기준시가 계산방법 해설」(2026.2)'],
    };
  } else {
    const h = BSP_HISTORY[y];
    if (!h) throw new Error(`${year}년 고시는 지원하지 않습니다 (${BSP_YEARS[BSP_YEARS.length - 1]}~${BSP_YEAR}년만 가능).`);
    const groupMap = y >= 2016 ? GROUP_FROM_2016 : GROUP_UNTIL_2015;
    const structures = h.structures.map(([key, no, index]) => ({
      key, no, index, group: groupMap[key], name: STRUCT_NAME_PAST[key] || STRUCT_NAME[key],
    }));
    structures.push({ key: 'etc', no: 0, name: STRUCT_NAME.etc, index: 100, group: 3 });
    const uses = h.uses.map(([no, cat, index, name]) => ({ no, cat, index, name }));
    uses.push({ no: 0, cat: '기타', index: 100, name: '기타 — 어느 용도로도 분류 곤란' });
    n = {
      year: y, basePrice: h.base, groups: y >= 2016 ? BSP_GROUPS : GROUPS_UNTIL_2015, structures, uses,
      location: h.location,
      scheme: h.adj === 'D' ? (y >= 2023 ? SCHEME_D : SCHEME_D_UNTIL_2022) : ADJ_SCHEMES[h.adj],
      mech: { unit: h.mech[0], group: h.mech[1] },
      lawRef: [...LAW_COMMON,
        `국세청 고시 「${y}.1.1. 시행 건물 기준시가」`,
        '국세청 「2026년 건물 기준시가 계산방법 해설」(2026.2) 참고자료 — 연도별 건물 기준시가'],
    };
  }
  noticeCache.set(y, n);
  return n;
}

export const findStructure = (key, year) => getNotice(year).structures.find((s) => s.key === key);
export const findUse = (no, year) => getNotice(year).uses.find((u) => u.no === Number(no));

/**
 * 위치지수 — ㎡당 개별공시지가로 구간을 찾는다 (책 32쪽).
 * @param {number} landPrice ㎡당 개별공시지가 [원]
 * @param {number} [year=2026] 고시 적용 연도 — 구간 수가 2013년까지 13개, 2014년 25개, 2015년부터 45개
 * @returns {{ no: number, index: number, from: number, to: number|null }}
 */
export function locationIndex(landPrice, year) {
  const BSP_LOCATION = getNotice(year).location;     // 그 해 표 (아래 코드는 이 이름을 그대로 쓴다)
  const p = Number(landPrice) || 0;
  let i = 0;
  for (let k = 0; k < BSP_LOCATION.length; k++) if (p >= BSP_LOCATION[k][0]) i = k;
  return {
    no: i + 1,
    index: BSP_LOCATION[i][1],
    from: BSP_LOCATION[i][0],
    to: i + 1 < BSP_LOCATION.length ? BSP_LOCATION[i + 1][0] : null,
  };
}

/**
 * 여러 필지의 부속토지 → 토지면적 가중평균 ㎡당 공시지가 (책 33쪽 나.(3))
 * @param {{ area: number, price: number }[]} lots
 * @returns {{ avgPrice: number, totalArea: number, totalValue: number }}
 */
export function weightedLandPrice(lots) {
  const valid = (lots || []).filter((l) => Number(l.price) > 0);
  if (valid.length === 0) return { avgPrice: 0, totalArea: 0, totalValue: 0 };
  // 면적을 안 적은 필지가 있으면 가중평균을 낼 수 없으므로 단순평균으로 처리
  const hasAllArea = valid.every((l) => Number(l.area) > 0);
  if (!hasAllArea) {
    const avg = valid.reduce((s, l) => s + Number(l.price), 0) / valid.length;
    return { avgPrice: avg, totalArea: 0, totalValue: 0 };
  }
  const totalArea = valid.reduce((s, l) => s + Number(l.area), 0);
  const totalValue = valid.reduce((s, l) => s + Number(l.area) * Number(l.price), 0);
  return { avgPrice: totalValue / totalArea, totalArea, totalValue };
}

/**
 * 경과연수별 잔가율 (책 34~38쪽)
 *   잔가율 = 1 − (1 − 0.1) × 경과연수 ÷ 내용연수   (하한 0.1 — 내용연수가 지난 건물은 최종연도 잔가율)
 *   경과연수 = 2026 − 신축연도  (2026년 신축 = 0년 → 1.000, 2025년 신축 = 1년)
 *
 * 리모델링(건축법 시행령 §3의2 대수선)한 건물 — 상속·증여에만 적용 (책 35~36쪽)
 *   Rn = 1 − (1 − R) × (n − 0.3ⓝ) ÷ N     ⓝ: 리모델링 시점의 경과연수(≤ N), n − 0.3ⓝ > N 이면 Rn = R
 *
 * @param {1|2|3|4} group 내용연수 그룹
 * @param {number} builtYear 신축연도
 * @param {{ remodelYear?: number, year?: number }} [opts]
 *   remodelYear: 리모델링(대수선) 연도 — 상속·증여일 때만 넘긴다
 *   year: 고시 적용 연도(기본 2026). 2009~2015년 고시는 Ⅰ·Ⅱ그룹 최종잔존가치율이 20% (연 상각률 0.016·0.02)
 */
export function residualRate(group, builtYear, opts = {}) {
  const notice = getNotice(opts.year);
  const Y = notice.year;                                      // 경과연수 = 고시 적용 연도 − 신축연도
  const g = notice.groups[group];
  const N = g.life;
  const R = g.final;                                          // 최종잔존가치율
  const n = Math.max(Y - Number(builtYear), 0);
  const base = Math.max(round(1 - (1 - R) * n / N, 6), R);
  const out = { year: Y, group, groupLabel: g.label, life: N, final: R, yearlyRate: g.rate, elapsed: n, baseRate: base, rate: base, remodel: null };

  const ry = Number(opts.remodelYear);
  if (ry && ry >= Number(builtYear) && ry <= Y) {
    const m = Math.min(ry - Number(builtYear), N);            // ⓝ: 리모델링 시점 경과연수 (N 이하)
    const eff = n - 0.3 * m;                                  // n − 0.3ⓝ
    const rn = eff > N ? R : Math.max(round(1 - (1 - R) * eff / N, 6), R);
    out.remodel = { year: ry, elapsedAtRemodel: m, surcharge: round(rn - base, 6) };
    out.rate = rn;
  }
  return out;
}

const floorsAdjNo = (scheme, f) => scheme.floors.find(([max]) => f <= max)[1];
const areaAdjNo = (scheme, a) => scheme.area.find(([lt]) => a < lt)[1];

/**
 * 개별건물의 특성에 따른 조정률 (책 39~44쪽) — 상속·증여에만 적용.
 * 구분 Ⅰ~Ⅶ 각각에서 지수 하나씩을 골라 "모두 곱한다" (중복 적용, 책 43쪽 다.(2)).
 *
 * 번호(roof·ibs·adjIV…)는 "그 해 고시 표의 번호"다. 연도별 번호는 getNotice(year).scheme 에 들어 있다
 * (아래 설명의 번호는 2016~2026년 기준).
 *
 * @param {object} p
 * @param {number} [p.year=2026] 고시 적용 연도
 * @param {boolean} [p.hitech]  Ⅲ 첨단기능아파트 (2009~2014년 고시만)
 * @param {object} p.structure  findStructure() 결과
 * @param {object} p.use        findUse() 결과
 * @param {1|2|3} [p.roof]      Ⅰ 지붕재료 번호 — 구조지수 100 미만일 때만 적용
 * @param {number} [p.topFloors]   Ⅱ 건물 전체 최고층수 (지하층·옥탑 제외)
 * @param {number} [p.totalArea]   Ⅱ 건물 전체 연면적 (지하층·옥탑 포함)
 * @param {0|14|15} [p.ibs]        Ⅱ 지능형 건축물 인증
 * @param {'auto'|'none'|number} [p.adjII] Ⅱ 직접 지정 — 'auto'(자동 판정) / 'none'(미적용) / 지수(90~130)
 * @param {'none'|'detached'|'multi'} [p.houseKind] Ⅲ 주택 구분 — 단독주택 / 공동주택
 * @param {number} [p.houseArea]   Ⅲ 단독주택 연면적 또는 공동주택 전유면적
 * @param {number[]} [p.adjIV]     Ⅳ 해당 번호들 (20~25) — 가장 낮은 지수 하나만
 * @param {0|26|27} [p.adjV]       Ⅴ 일부 개축
 * @param {0|28|29|30} [p.adjVI]   Ⅵ 무벽건물
 * @param {number[]} [p.adjVII]    Ⅶ 해당 번호들 (31~37) — 가장 낮은 지수 하나만
 * @param {number} [p.damageRatio] Ⅶ 37번: 정상 사용 면적비율 (0~100 %)
 * @returns {{ rate: number, items: {sec:string,no:number,index:number,name:string}[], warnings: string[] }}
 */
export function adjustmentRate(p) {
  const items = [];
  const warnings = [];
  const S = getNotice(p.year).scheme;        // 그 해 조정률 표 체계
  const BSP_ADJ = S.table;                   // (아래 코드는 이 이름을 그대로 쓴다)
  const add = (no, index) => items.push({ sec: BSP_ADJ[no].sec, no, index: index ?? BSP_ADJ[no].index, name: BSP_ADJ[no].name });
  const { structure, use } = p;
  const residential = isResidential(use);

  // Ⅰ 지붕재료 — 구조지수가 100 미만인 경우에만
  if (S.roof.includes(Number(p.roof)) && structure.index < 100) add(Number(p.roof));

  // Ⅱ 최고층수·연면적·지능형 건축물 — 해당 항목 중 "가장 높은" 지수 하나
  //    통나무조 제외. 주거용건물은 아파트에 한해 최고층수 기준만 적용.
  const adjII = p.adjII ?? 'auto';
  if (adjII === 'auto') {
    if (structure.key !== 'log') {
      const cands = [];
      const floors = Number(p.topFloors) || 0;
      const total = Number(p.totalArea) || 0;
      if (residential) {
        if (isApartment(use) && floors > 0) cands.push(floorsAdjNo(S, floors));
      } else {
        if (floors > 0) cands.push(floorsAdjNo(S, floors));
        if (total > 0) cands.push(areaAdjNo(S, total));
        if (S.ibs.includes(Number(p.ibs))) cands.push(Number(p.ibs));
      }
      if (cands.length) add(cands.reduce((a, b) => (BSP_ADJ[b].index > BSP_ADJ[a].index ? b : a)));
    }
  } else if (adjII !== 'none' && Number(adjII) > 0) {
    items.push({ sec: 'Ⅱ', no: 0, index: Number(adjII), name: '최고층수·연면적·지능형 건축물 (직접 지정)' });
  }

  // Ⅲ 단독주택 연면적 / 공동주택 전유면적 — 가장 높은 지수 하나
  const ha = Number(p.houseArea) || 0;
  const iii = [];
  if (residential && ha > 0) {
    if (p.houseKind === 'detached') { if (ha >= 331) iii.push(S.detached[1]); else if (ha >= 264) iii.push(S.detached[0]); }
    if (p.houseKind === 'multi')    { if (ha >= 215) iii.push(S.multi[1]); else if (ha >= 149) iii.push(S.multi[0]); }
  }
  if (residential && p.hitech && S.hitech) iii.push(S.hitech);       // 첨단기능아파트 (2009~2014년)
  if (iii.length) add(iii.reduce((a, b) => (BSP_ADJ[b].index > BSP_ADJ[a].index ? b : a)));

  // Ⅳ 상가 1·2층, 지하층, 부속 주차장 등 — 해당 항목 중 "가장 낮은" 지수 하나
  const iv = (p.adjIV || []).map(Number).filter((n) => S.iv.includes(n));
  if (iv.length) {
    const pick = iv.reduce((a, b) => (BSP_ADJ[b].index < BSP_ADJ[a].index ? b : a));
    add(pick);
    if (S.shop.includes(pick) && !isShopFloorUse(use)) {
      warnings.push(`「${BSP_ADJ[pick].name}」 조정률은 숙박·판매·운수·위락·문화집회·운동·의료·업무·근린생활시설에 한해 적용합니다(책 44쪽). 선택한 용도(${use.cat})가 대상인지 확인하세요.`);
    }
  }

  // Ⅴ 일부 개축 (개축 부분에 한함)
  if (S.v.includes(Number(p.adjV))) add(Number(p.adjV));

  // Ⅵ 무벽건물
  if (S.vi.includes(Number(p.adjVI))) add(Number(p.adjVI));

  // Ⅶ 구조안전진단·철거대상·훼손 — 가장 낮은 지수 하나
  const vii = (p.adjVII || []).map(Number).filter((n) => S.vii.includes(n));
  if (vii.length) {
    const idx = (n) => (n === S.damage ? Math.min(Math.max(Number(p.damageRatio) || 0, 0), 100) : BSP_ADJ[n].index);
    const pick = vii.reduce((a, b) => (idx(b) < idx(a) ? b : a));
    add(pick, idx(pick));
  }

  const rate = round(items.reduce((acc, it) => acc * it.index / 100, 1), 6);
  return { rate, items, warnings };
}

/**
 * 건물 한 부분(같은 구조·용도·신축연도)의 기준시가.
 * 층별로 구조가 다르거나 용도가 여러 개면 부분별로 나눠 각각 계산한다 (책 68쪽).
 *
 * @param {object} part
 * @param {string} part.structure 구조 key (BSP_STRUCTURES)
 * @param {number} part.use       용도번호 (BSP_USES)
 * @param {number} part.area      평가대상 면적 ㎡ (집합건물은 전유+공용)
 * @param {number} part.builtYear 신축연도
 * @param {number} [part.remodelYear] 리모델링(대수선) 연도 — 상속·증여만
 *   + adjustmentRate() 의 입력 항목(roof, adjIV …)
 * @param {object} ctx { purpose: 'transfer'|'inherit', year, locIndex: number, topFloors, totalArea, ibs }
 */
export function calcPart(part, ctx) {
  const notice = getNotice(ctx.year);
  const structure = findStructure(part.structure, notice.year);
  const use = findUse(part.use, notice.year);
  if (!structure) throw new Error(`알 수 없는 구조: ${part.structure}`);
  if (!use) throw new Error(`알 수 없는 용도번호: ${part.use}`);
  const isInherit = ctx.purpose === 'inherit';
  const area = Number(part.area) || 0;

  const residual = residualRate(structure.group, part.builtYear,
    { year: notice.year, remodelYear: isInherit ? part.remodelYear : undefined });
  const adj = isInherit
    ? adjustmentRate({ ...part, year: notice.year, structure, use, topFloors: ctx.topFloors, totalArea: ctx.totalArea, ibs: ctx.ibs })
    : { rate: 1, items: [], warnings: [] };

  // 지수는 정수(예: 115)로 곱한 뒤 나눠 부동소수 오차를 줄인다. 1,000원 미만 버림.
  const raw = notice.basePrice * structure.index * use.index * ctx.locIndex / 1_000_000 * residual.rate * adj.rate;
  const perM2 = Math.floor((raw + 1e-6) / 1000) * 1000;
  const value = Math.round(perM2 * area);

  return {
    label: part.label || '',
    structure, use, area,
    structureIndex: structure.index,
    useIndex: use.index,
    locIndex: ctx.locIndex,
    residual,
    adjustment: adj,
    adjApplied: isInherit,
    rawPerM2: raw,
    perM2,
    value,
  };
}

/**
 * 기계식주차전용빌딩 (책 15쪽 61번, 17쪽 (11))
 *   기준시가 = 6,000,000원 × 경과연수별잔가율(내용연수 30년) × 주차대수
 *   신축가격기준액·구조지수·위치지수·건물면적·조정률은 적용하지 않는다.
 *
 * 연도별 기준: 2016년~ 600만원·내용연수 30년 / 2015년 600만원·20년 / 2014년 575만원·20년
 *              2013년 550만원·20년 / 2009~2012년 500만원·20년
 */
export function calcMechanicalParking({ builtYear, slots, year }) {
  const notice = getNotice(year);
  const { unit, group } = notice.mech;
  const residual = residualRate(group, builtYear, { year: notice.year });
  const n = Number(slots) || 0;
  return {
    year: notice.year, unit,
    residual, slots: n,
    perSlot: unit * residual.rate,
    value: Math.round(unit * residual.rate * n),
  };
}

/**
 * 건물 기준시가 계산 (2009~2026년 고시)
 *
 * @param {object} input
 * @param {number} [input.year=2026] 고시 적용 연도 — 양도·취득·상속·증여일이 속하는 연도
 * @param {'transfer'|'inherit'} input.purpose  transfer: 양도소득세 / inherit: 상속세·증여세
 * @param {{ area: number, price: number }[]} [input.lots]  부속토지 필지별 면적·㎡당 개별공시지가
 * @param {number} [input.landPrice]   ㎡당 개별공시지가 (필지가 하나면 이것만)
 * @param {boolean} [input.noLandPrice] 수상가옥 등 공시지가 산정 곤란 → 위치지수 100
 * @param {number} [input.topFloors]   건물 전체 최고층수 (지하·옥탑 제외)
 * @param {number} [input.totalArea]   건물 전체 연면적 (지하·옥탑 포함)
 * @param {0|14|15} [input.ibs]        지능형 건축물 인증
 * @param {object[]} input.parts       평가 대상 부분들 (calcPart 참조)
 */
export function calcBuildingStandardPrice(input) {
  const purpose = input.purpose === 'transfer' ? 'transfer' : 'inherit';
  const notice = getNotice(input.year);
  const warnings = [];

  // 위치지수
  const lots = (input.lots && input.lots.length) ? input.lots : [{ area: 0, price: input.landPrice }];
  const land = weightedLandPrice(lots);
  let loc;
  if (input.noLandPrice) {
    loc = { no: 0, index: 100, from: null, to: null, fixed: true };
  } else {
    loc = locationIndex(land.avgPrice, notice.year);
    if (!(land.avgPrice > 0)) warnings.push(`㎡당 개별공시지가가 입력되지 않아 위치지수 최저 구간(${loc.index})으로 계산했습니다.`);
  }

  const ctx = { purpose, year: notice.year, locIndex: loc.index, topFloors: input.topFloors, totalArea: input.totalArea, ibs: input.ibs };
  const parts = (input.parts || []).map((p) => calcPart(p, ctx));
  for (const p of parts) {
    for (const w of p.adjustment.warnings) warnings.push(w);
    if (purpose === 'inherit' && !p.adjustment.items.some((it) => it.sec === 'Ⅱ')
        && !isResidential(p.use) && p.structure.key !== 'log') {
      warnings.push('건물 전체 최고층수·연면적이 입력되지 않아 조정률 Ⅱ(최고층수·연면적)를 적용하지 않았습니다.');
    }
  }

  const total = parts.reduce((s, p) => s + p.value, 0);
  const totalArea = parts.reduce((s, p) => s + p.area, 0);

  return {
    year: notice.year,
    purpose,
    basePrice: notice.basePrice,
    land, location: loc,
    parts, total, totalArea,
    warnings: [...new Set(warnings)],
    lawRef: notice.lawRef,
  };
}
