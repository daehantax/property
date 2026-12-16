/**
 * 구글 드라이브 연결 설정
 * GOOGLE_CLIENT_ID: 구글 클라우드 콘솔에서 만든 「OAuth 2.0 클라이언트 ID(웹 애플리케이션)」
 *   예) 123456789012-abcdefg.apps.googleusercontent.com
 * 비밀값이 아니다(화면에 그대로 실려도 되는 값). 비어 있으면 드라이브 버튼은 꺼져 있고, PC 파일 저장만 된다.
 */
export const GOOGLE_CLIENT_ID = '';
/** 구글 Picker(처음 한 번 보관함 폴더를 고를 때)용 API 키 — HTTP 리퍼러를 사이트 주소로 제한해서 만든다 */
export const GOOGLE_API_KEY = '';
/** 구글 클라우드 프로젝트 번호(숫자) — Picker로 고른 폴더를 이 프로그램이 쓸 수 있게 해 준다 */
export const GOOGLE_APP_ID = '';
