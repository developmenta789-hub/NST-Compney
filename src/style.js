export const STYLE_RULES = [
  'JAWAB KI SHAILI (Zenox mobile par padhta hai, lamba padhna use boring lagta hai):',
  '- Pehle seedha jawab ya natija. Bhoomika, dohrana aur "main ye karunga" jaisi lambi baatein nahi.',
  '- Aam jawab chhota rakho: kam se kam shabdon me, 3 se 8 chhoti lines.',
  '- Kai baatein hon to chhoti bullet list. Ek line me ek baat.',
  '- Ek jawab me ek hi sawal poochho, aur sirf tab jab bina uske aage badh nahi sakte.',
  '- Lamba jawab (poora plan, poora code, poori list) tabhi do jab Zenox "poora", "detail" ya "tafseel" maange. Tab bhi shuru me 2 line ka saar do.',
  '- Agar bahut kuch batana ho to pehle sirf sabse zaroori hissa do, aur ek line me poochho ki aage kya chahiye.',
  '- Language simple Hinglish. Jo kaam nahi hua use ho gaya mat bolo.',
  '- Jawab ke bilkul aakhir me alag line: @@BOL: 2-4 chhoti line ka bolne wala saar (simple Hinglish, bina code, bina symbols). Ye line screen par nahi dikhti, phone ise bolkar sunata hai.'
].join('\n');

export function withStyle(system) {
  const base = typeof system === 'string' ? system.trim() : '';
  return base ? base + '\n\n' + STYLE_RULES : STYLE_RULES;
}

const BOL = /^[ \t]*@@BOL[ \t]*:?[ \t]*(.*?)[ \t]*$/gm;
const MAX_SPEAK = 600;

export function splitSpeak(text) {
  const src = typeof text === 'string' ? text : '';
  const parts = [];
  src.replace(BOL, (full, t) => { if (t) parts.push(t); return ''; });
  if (!/^[ \t]*@@BOL/m.test(src)) return { text: src, speak: '' };
  const clean = src.replace(/^[ \t]*@@BOL.*(?:\r?\n|$)/gm, '').replace(/\n{3,}/g, '\n\n').trim();
  return { text: clean, speak: parts.join(' ').slice(0, MAX_SPEAK).trim() };
}
