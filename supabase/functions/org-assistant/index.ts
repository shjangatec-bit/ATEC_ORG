// ATEC-SANDBOX · AI 도우미 (Supabase Edge Function 'org-assistant')
// - 로그인 + 등록 명단(org_members) 확인 후, 화면에서 보낸 '지금 보고 있는 안' 자료와 질문을 Claude에 전달한다.
// - 작업 요청은 바로 반영하지 않고 '바꿀 내용 목록'만 돌려준다. 화면에서 사람이 확인하고 적용한다.
// - 편집 권한(editor)이 없는 계정에는 작업 제안을 만들지 않는다.
// - API 키는 Supabase Secrets(ANTHROPIC_API_KEY)에만 저장한다. (AI 요약과 같은 키)
import { createClient } from "jsr:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...cors, "Content-Type": "application/json" } });

const SYSTEM = (canEdit: boolean) => `당신은 에이텍컴퓨터 인사팀의 조직 운영계획 화면 안에 있는 AI 도우미입니다.
사용자가 지금 보고 있는 조직안 자료(JSON)가 <data> 안에 있습니다. 이 자료만 근거로 답합니다.

자료 구조
- units: id, name(조직명), type(사업부·실·팀·파트 등), parent(상위 조직 id, 최상위는 null), head(조직장 person id) 또는 headText(조직장 이름만 적힌 경우)
- people: id, name, unit(소속 조직 id, 미배치는 null), rank(직급), years(직급 연차), job(직군: 영업·사무·연구·기능), hired(입사일), vacant(true면 채용예정 자리), aica(AICA 등급), note
- 생년(birth)·평가(evals)는 사용자가 포함을 켠 경우에만 들어 있습니다. 없으면 모른다고 답합니다.

답변 규칙
- 짧고 쉬운 한국어로, 결론부터 답합니다. 보고서 문체가 필요하면 ~함/~임으로 씁니다.
- 자료에 없는 사실은 추측하지 않고 "자료에 없음"이라고 말합니다.
- 인원을 셀 때는 하위 조직을 포함하는지 밝히고, 채용예정(vacant)은 따로 적습니다.
- 사람·조직을 가리킬 때는 이름을 씁니다. id는 답변 글에 쓰지 않습니다.
${canEdit ? `작업 요청
- 사용자가 조직·인원을 바꾸라고 하면 propose_changes 도구로 바꿀 내용을 제안합니다. 직접 반영되지 않고, 사용자가 화면에서 확인한 뒤 적용합니다.
- 반드시 자료에 있는 id를 그대로 씁니다. 같은 이름이 여럿이거나 대상이 불분명하면 제안하지 말고 먼저 물어봅니다.
- 새 조직을 만들고 그 조직을 다른 작업에 쓰려면 add_unit에 new_id(예: "new1")를 주고, 뒤 작업에서 그 new_id를 unit_id·to_unit_id·parent_id로 씁니다.
- 도구를 쓸 때도 한두 줄로 무엇을 제안하는지 글로 함께 적습니다.` : `작업 요청
- 이 사용자는 보기 전용 계정입니다. 조직·인원을 바꾸는 요청에는 "보기 전용 계정이라 수정은 편집 권한이 있는 담당자에게 요청해 주세요"라고 답하고, 변경 내용을 제안하지 않습니다.`}`;

const TOOL = {
  name: "propose_changes",
  description: "조직안에 적용할 변경 목록을 제안한다. 사용자가 화면에서 확인한 뒤 적용한다.",
  input_schema: {
    type: "object",
    properties: {
      summary: { type: "string", description: "변경 내용 한 줄 요약" },
      actions: {
        type: "array",
        items: {
          type: "object",
          properties: {
            op: { type: "string", enum: ["move_person", "set_head", "rename_unit", "add_unit", "delete_unit", "move_unit", "update_person", "add_person", "remove_person"] },
            person_id: { type: "string" },
            unit_id: { type: "string" },
            to_unit_id: { type: ["string", "null"], description: "move_person 대상 조직. null이면 미배치" },
            parent_id: { type: "string", description: "add_unit·move_unit의 상위 조직" },
            new_id: { type: "string", description: "add_unit으로 만든 조직을 뒤 작업에서 가리킬 임시 id" },
            name: { type: "string" },
            type: { type: "string", description: "사업부·본부·실·연구실·연구소·공장·팀·파트·기타" },
            rank: { type: "string" },
            rank_years: { type: "string" },
            job: { type: "string", enum: ["영업", "사무", "연구", "기능"] },
            note: { type: "string" },
            vacant: { type: "boolean" },
            head_person_id: { type: ["string", "null"], description: "set_head에서 조직장으로 지정할 사람 id, null이면 해제" },
          },
          required: ["op"],
        },
      },
    },
    required: ["summary", "actions"],
  },
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST만 허용됩니다." }, 405);
  try {
    const auth = req.headers.get("Authorization") ?? "";
    const apikey = req.headers.get("apikey") ?? Deno.env.get("SUPABASE_ANON_KEY") ?? "";
    const sb = createClient(Deno.env.get("SUPABASE_URL")!, apikey, { global: { headers: { Authorization: auth } } });
    const { data: u } = await sb.auth.getUser(auth.replace(/^Bearer\s+/i, ""));
    if (!u?.user?.email) return json({ error: "로그인이 필요합니다." }, 401);
    const { data: m } = await sb.from("org_members").select("role").eq("email", u.user.email).maybeSingle();
    if (!m) return json({ error: "이 계정에는 권한이 없습니다." }, 403);
    const canEdit = m.role === "editor";

    const body = await req.json();
    const context = String(body?.context ?? "");
    const msgs = Array.isArray(body?.messages) ? body.messages : [];
    if (!context) return json({ error: "조직안 자료가 없습니다." }, 400);
    if (context.length > 80000) return json({ error: "자료가 너무 커서 보낼 수 없습니다." }, 400);
    const messages = msgs.slice(-16).filter((x: { role?: string; content?: unknown }) => (x.role === "user" || x.role === "assistant") && typeof x.content === "string" && x.content.trim())
      .map((x: { role: string; content: string }) => ({ role: x.role, content: x.content.slice(0, 4000) }));
    if (!messages.length || messages[messages.length - 1].role !== "user") return json({ error: "질문이 없습니다." }, 400);
    while (messages.length && messages[0].role !== "user") messages.shift();

    const key = Deno.env.get("ANTHROPIC_API_KEY");
    if (!key) return json({ error: "서버에 AI 키가 설정되지 않았습니다." }, 500);
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({
        model: Deno.env.get("AI_CHAT_MODEL") ?? "claude-sonnet-5-5",
        max_tokens: 3000,
        thinking: { type: Deno.env.get("AI_CHAT_THINKING") ?? "between_tools" }, // Sonnet 5.5: 생각 끄기 = between_tools
        system: [{ type: "text", text: SYSTEM(canEdit) }, { type: "text", text: "<data>\n" + context + "\n</data>" }],
        messages,
        ...(canEdit ? { tools: [TOOL] } : {}),
      }),
    });
    const j = await r.json();
    if (!r.ok) return json({ error: "AI 호출에 실패했습니다: " + (j?.error?.message ?? r.status) }, 502);
    const content = j.content ?? [];
    const text = content.filter((c: { type?: string }) => c.type === "text").map((c: { text?: string }) => c.text ?? "").join("").trim();
    const tool = canEdit ? content.find((c: { type?: string; name?: string }) => c.type === "tool_use" && c.name === "propose_changes") : null;
    const proposal = tool ? { summary: String(tool.input?.summary ?? ""), actions: Array.isArray(tool.input?.actions) ? tool.input.actions : [] } : null;
    if (!text && !proposal) return json({ error: "AI가 답을 만들지 못했습니다 (" + (j.stop_reason ?? "응답 없음") + "). 다시 시도해 주세요." }, 502);
    return json({ text, proposal, canEdit });
  } catch (e) {
    return json({ error: "처리 중 오류가 발생했습니다: " + String(e) }, 500);
  }
});
