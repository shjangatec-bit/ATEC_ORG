# AI 도우미 설정 방법

조직도 화면 오른쪽 아래 **[AI 도우미]** 대화창이 동작하려면 Supabase에 서버 기능 1개를 더 등록해야 합니다. (처음 1회)
AI 키는 'AI 요약'에서 이미 등록한 `ANTHROPIC_API_KEY`를 그대로 씁니다.

## 1. 서버 기능(Edge Function) 등록
1. Supabase 대시보드 → ATEC-ORG 프로젝트 → 왼쪽 **Edge Functions**
2. **Deploy a new function → Via Editor**
3. 함수 이름: `org-assistant` (철자 그대로)
4. 편집기 내용을 지우고 `supabase/functions/org-assistant/index.ts` 내용을 그대로 붙여넣기 → **Deploy**
5. 함수 설정에서 **Verify JWT(로그인 확인)**가 켜져 있는지 확인

## 2. 확인
조직도 → 오른쪽 아래 **AI 도우미** → "27년 안 영업 인원 몇 명이야?" 입력 → 답이 나오면 완료

## 선택: 모델 바꾸기
기본은 `claude-sonnet-5-5`입니다. 비용을 줄이려면 Secrets에 `AI_CHAT_MODEL` = `claude-haiku-5-5`를 추가하세요.

## 동작 방식과 보안
- 로그인하고 권한 명단(org_members)에 있는 계정만 쓸 수 있습니다.
- AI에는 지금 보고 있는 안의 조직·이름·직급·연차·직군·입사일·AICA 등급만 보냅니다. 생년·평가는 대화창의 **생년·평가 포함**을 켰을 때만 보냅니다.
- 변경 요청은 AI가 '바꿀 내용 목록'만 돌려주고, 화면에서 **적용**을 눌러야 반영됩니다. 적용 후에도 되돌리기가 되고, 저장 버튼을 눌러야 서버에 남습니다.
- 보기 전용 계정에는 서버가 변경 제안을 만들지 않습니다(질문만 가능).
- Anthropic API로 보낸 내용은 기본적으로 모델 학습에 쓰지 않고, 30일 안에 삭제됩니다(이용정책 위반 시 최대 2년 보관). 출처: https://privacy.claude.com/en/articles/7996866-how-long-do-you-store-my-organization-s-data
