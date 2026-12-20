// 상담 보고서 초안 생성 — Supabase Edge Function (서버에서만 실행)
//
// 브라우저 → (로그인 토큰) → 이 함수 → Claude API
// · Anthropic API 키는 이 함수의 비밀 값(property_tax_consult)에만 있고 브라우저로 나가지 않는다.
// · 허용 계정 목록(allowed_users)에 있는 로그인 사용자만 쓸 수 있다.
// · 요청을 받으면 상담 건을 '작성 중'으로 저장하고 바로 응답한 뒤, 뒤에서 보고서를 만들어 같은 행에 저장한다.
//   화면은 그 행을 몇 초마다 다시 읽어 진행 상황을 보여 준다.
//
// 계산 엔진은 저장소의 특정 커밋에 고정해서 불러온다. 엔진을 고친 뒤에는 ENGINE_COMMIT 을 바꿔 다시 배포해야 한다.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import Anthropic from "npm:@anthropic-ai/sdk@1.23.0";
import { createClient } from "npm:@supabase/supabase-js@2.120.1";
import { maskResidentNumbers, runConsult } from "https://raw.githubusercontent.com/daehantax/property/1890758f81421ac9aa6ae3eaea14e3403cf77d71/tax-ai-consulting/src/consult/run.js";

const ALLOWED_ORIGINS = ["https://daehantax.github.io", "http://localhost:3000", "http://127.0.0.1:3000"];
const DAILY_LIMIT = 40;          // 계정당 하루 보고서 생성 상한 (비용 보호)
const MAX_QUESTION = 20000;      // 질의 글자 수 상한

function cors(req: Request): Record<string, string> {
  const origin = req.headers.get("origin") ?? "";
  return {
    "Access-Control-Allow-Origin": ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0],
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}

function json(req: Request, status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...cors(req), "Content-Type": "application/json" } });
}

const text = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max);

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(req) });
  if (req.method !== "POST") return json(req, 405, { error: "POST 만 받습니다." });

  const url = Deno.env.get("SUPABASE_URL")!;
  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

  // 1) 로그인 확인 — 토큰을 Supabase 에 물어 사용자를 확인한다
  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data: userData, error: userErr } = await admin.auth.getUser(token);
  const user = userData?.user;
  if (userErr || !user?.email) return json(req, 401, { error: "로그인이 필요합니다." });

  // 2) 허용 계정 확인
  const { data: allowed } = await admin.from("allowed_users").select("email").ilike("email", user.email).maybeSingle();
  if (!allowed) return json(req, 403, { error: "이 계정은 상담 기능을 쓸 수 없습니다." });

  // 3) 입력 확인
  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return json(req, 400, { error: "요청 형식이 잘못되었습니다." }); }
  const question = maskResidentNumbers(text(body.question, MAX_QUESTION + 1));
  if (!question) return json(req, 400, { error: "질의 내용을 입력하세요." });
  if (question.length > MAX_QUESTION) return json(req, 400, { error: `질의는 ${MAX_QUESTION}자까지 입력할 수 있습니다.` });
  const clientName = maskResidentNumbers(text(body.client_name, 100));
  const clientRef = text(body.client_ref, 100);
  const taxKind = text(body.tax_kind, 50);

  // 비밀 값 이름: property_tax_consult (Supabase 에 저장한 이름). 예전 이름 ANTHROPIC_API_KEY 도 읽는다.
  const apiKey = Deno.env.get("property_tax_consult") ?? Deno.env.get("ANTHROPIC_API_KEY");
  if (!apiKey) return json(req, 503, { error: "서버에 AI 키가 설정되어 있지 않습니다. Supabase 대시보드 → Edge Functions → Secrets 에 property_tax_consult 라는 이름으로 넣어 주세요." });

  // 4) 하루 사용량 상한
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const { count } = await admin.from("consults").select("id", { count: "exact", head: true }).eq("user_id", user.id).gte("created_at", since);
  if ((count ?? 0) >= DAILY_LIMIT) return json(req, 429, { error: `하루 ${DAILY_LIMIT}건까지 만들 수 있습니다. 내일 다시 시도하세요.` });

  // 5) 상담 건을 '작성 중'으로 저장하고 바로 응답
  const { data: row, error: insErr } = await admin.from("consults").insert({
    user_id: user.id, client_name: clientName, client_ref: clientRef, tax_kind: taxKind,
    title: question.split("\n")[0].slice(0, 80), question, status: "running", progress: "준비 중…",
  }).select("id").single();
  if (insErr || !row) return json(req, 500, { error: "상담 건을 저장하지 못했습니다." });

  const update = (patch: Record<string, unknown>) => admin.from("consults").update(patch).eq("id", row.id);

  const work = (async () => {
    try {
      const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" }).format(new Date());
      const r = await runConsult({
        client: new Anthropic({ apiKey }), question, clientName, taxKind, today,
        onProgress: async (msg: string) => { await update({ progress: msg }); },
      });
      await update({ status: "draft", progress: "완료", report_md: r.reportMd, calc: r.calc, sources: r.sources, usage: { ...r.usage, model: r.model } });
    } catch (err) {
      console.error("consult failed", row.id, err);
      await update({ status: "error", progress: "", error: String((err as Error)?.message ?? err).slice(0, 500) });
    }
  })();
  // 응답을 보낸 뒤에도 작업이 끝날 때까지 함수를 살려 둔다
  // deno-lint-ignore no-explicit-any
  (globalThis as any).EdgeRuntime?.waitUntil(work);

  return json(req, 202, { id: row.id });
});
