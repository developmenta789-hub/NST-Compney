export class ProviderError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

export const MESSAGES = {
  login: ['401', 'Login nahi hai ya token purana hai. Dobara login karo.'],
  not_owner: ['403', 'Ye account owner nahi hai.'],
  paused: ['423', 'Pause All ON hai. Agents abhi kaam nahi karenge.'],
  bad_request: ['400', 'Request galat hai.'],
  too_large: ['413', 'Request bahut badi hai.'],
  agent_missing: ['404', 'Ye agent nahi mila.'],
  agent_off: ['409', 'Ye agent OFF hai, isse chat nahi ho sakti.'],
  rate_limit: ['429', 'Bahut jaldi jaldi message bheje. Thodi der ruko.'],
  setup: ['503', 'AI ka setup chahiye. Server me AI_PROVIDER, AI_MODEL aur AI_API_KEY set karo.'],
  ai_limit: ['429', 'AI ki free limit abhi khatam hai. Thodi der baad ya kal try karo.'],
  ai_auth: ['502', 'AI key galat ya band hai. Server ki AI_API_KEY check karo.'],
  ai_model: ['502', 'AI model nahi mila. Server ki AI_MODEL check karo.'],
  ai_blocked: ['502', 'AI ne is message ka jawab nahi diya (safety filter). Message badal kar try karo.'],
  ai_timeout: ['504', 'AI ne time par jawab nahi diya. Dobara try karo.'],
  ai_error: ['502', 'AI se jawab nahi aaya. Dobara try karo.'],
  empty_reply: ['502', 'AI ka jawab khali aaya. Dobara try karo.'],
  chat_missing: ['404', 'Ye chat nahi mili. Pehle chat banao.'],
  turn_busy: ['409', 'Is chat me ek turn abhi chal raha hai. Thodi der ruko.'],
  run_changed: ['409', 'Run beech me badal gaya ya Stop hua. Chat dobara kholkar dekho.'],
  not_over: ['409', 'Is run ka budget khatam nahi hua, aage badhane ki zaroorat nahi.'],
  day_limit: ['429', 'Aaj ki AI calls ki limit poori ho gayi. Kal try karo ya Settings se limit badhao.'],
  bad_proposal: ['400', 'Proposal sahi format me nahi hai.'],
  approval_missing: ['404', 'Ye approval nahi mila.'],
  not_pending: ['409', 'Ye approval pehle hi approve ya reject ho chuka hai.'],
  max_agents: ['409', 'Agents ki limit poori hai (max 12 ya settings ki maxAgents). Naya agent abhi nahi ban sakta.'],
  agent_exists: ['409', 'Is id ka agent pehle se hai.'],
  core_agent: ['409', 'Core agent (Manager, Checker) OFF nahi ho sakta.'],
  already_in_state: ['409', 'Agent pehle se isi halat me hai.'],
  terminal_off: ['409', 'Terminal band hai (Settings me Terminal band ON hai ya terminalMax 0 hai).'],
  terminal_max: ['409', 'Terminal ek saath max 2 agents ke paas ho sakta hai. Pehle kisi ek ka terminal wapas lo.'],
  already_leased: ['409', 'Is agent ke paas terminal pehle se hai.'],
  no_lease: ['409', 'Is agent ke paas abhi terminal nahi hai.'],
  job_missing: ['404', 'Ye command-job nahi mila.'],
  job_state: ['409', 'Is command ki halat ab ye kaam nahi karne deti (pehle hi chal chuki, mana ho chuki, ya natija pehle hi ja chuka).'],
  job_expired: ['409', 'Is command ka card purana ho gaya (2 ghante se zyada). Agent se dobara maango.'],
  job_busy: ['409', 'Ek command abhi Termux me chal rahi hai. Pehle uska natija aane do.'],
  job_blocked: ['409', 'Ye command ab block hai (server ki jaanch me). Chalayi nahi jayegi.'],
  confirm_needed: ['409', 'Ye laal (khatarnak) command hai. Chetavni padhkar dobara pakka confirm karo.'],
  auto_off: ['409', 'Auto-safe band hai (Settings). Chalao dabakar chalao.'],
  auto_not_safe: ['409', 'Ye hara (safe) command nahi hai, apne aap nahi chalegi. Chalao dabao.'],
  run_active: ['409', 'Pehle chalta hua run ya naya message poora hone do (ya Stop karo), phir natija agent ko bhejo.'],
  ticket_lost: ['404', 'Is kaam ka record server par nahi mila (server dobara shuru hua ho sakta hai). Chat dobara kholkar dekho.'],
  not_found: ['404', 'Ye address nahi hai.'],
  method: ['405', 'Ye method allowed nahi hai.'],
  internal: ['500', 'Server me gadbad hui. Dobara try karo.']
};

export function errorBody(code, extra) {
  const m = MESSAGES[code] || MESSAGES.internal;
  return { status: Number(m[0]), body: { ok: false, code: MESSAGES[code] ? code : 'internal', message: m[1], ...(extra || {}) } };
}
