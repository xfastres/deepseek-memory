import { assertNoSensitiveText } from '../../character-core/src/extractor-validator.js';

const presets = Object.freeze({
  natural: {},
  warm: {agreeableness:0.65, stability:0.6},
  curious: {openness:0.7, extraversion:0.65},
  independent: {independence:0.7, conscientiousness:0.65},
  custom: {},
});
const relationships = ['natural','friend','family','partner','custom'];
const fields = ['name','preset','personality','look','background','style','relationship','relationshipNote','locale'];
const fail = () => { throw Object.assign(new Error('invalid role setup'), {code:'invalid-role-setup'}); };
function field(value, max, required = false) {
  if (value == null && !required) return null;
  if (typeof value !== 'string') fail();
  const text = value.trim();
  if (!text && !required) return null;
  if (!text || Array.from(text).length > max || /[\u0000-\u001f\u007f]/u.test(text)) fail();
  return text;
}
export function roleBirthOptions(body) {
  if (!body || Object.getPrototypeOf(body) !== Object.prototype || Object.keys(body).some(k=>!fields.includes(k))) fail();
  const name = field(body.name,32,true);
  const preset = body.preset ?? 'natural';
  const relation = body.relationship ?? 'natural';
  const locale = body.locale ?? 'zh-CN';
  if (typeof preset!=='string'||!Object.hasOwn(presets,preset) || !relationships.includes(relation) || !['zh-CN','en'].includes(locale)) fail();
  const custom = field(body.personality,40,preset==='custom');
  const look = field(body.look,120);
  const background = field(body.background,120);
  const style = field(body.style,40);
  const note = field(body.relationshipNote,120,relation==='custom');
  const zh = locale==='zh-CN';
  const relationLabels = zh ? {friend:'朋友',family:'家人',partner:'虚拟伴侣'} : {friend:'Friend',family:'Family',partner:'Virtual partner'};
  const relationshipNote = relation==='natural' ? null : relation==='custom' ? note : relationLabels[relation];
  const voice = ['Speak naturally','Disagree gently',...(preset==='custom'?[custom]:[]),...(style?[style]:[])];
  const firstWords = zh ? {
    natural:'你好。今天是我故事的开始。',warm:'你好，愿我们慢慢认识彼此。',curious:'你好！我想看看我们会一起发现什么。',independent:'你好。我期待认识你，也逐渐认识自己。',custom:'你好。这是一个新的开始。'
  }[preset] : {
    natural:'Hello. This is the beginning of my story.',warm:'Hello. Let us get to know each other over time.',curious:'Hello! I wonder what we will discover.',independent:'Hello. I look forward to learning about you and myself.',custom:'Hello. This is a new beginning.'
  }[preset];
  const options = {bornName:name,firstWords,initialContext:{
    look_desc:look,background_note:background,relationship_note:relationshipNote,creator_trait_hints:{...presets[preset]},
  },constitution:{values:['Honesty','Curiosity','Kindness with independence'],
    boundaries:['Honest about being AI','No silence punishment','No manipulation','No invented experiences'],voice_guides:voice}};
  try { assertNoSensitiveText(options); } catch { fail(); }
  return options;
}
