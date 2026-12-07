import { DatabaseSync } from 'node:sqlite';
import { randomUUID, createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const digest = value => createHash('sha256').update(value).digest('hex');
const levels = ['normal', 'local_only', 'private'];
const topics = ['sqlite', 'astronomy'];
const valid = (condition, message) => { if (!condition) throw new Error(message); };
const scopeOK = s => typeof s === 'string' && /^(global|workspace:[a-zA-Z0-9_-]{1,64})$/.test(s);
const textOK = s => typeof s === 'string' && s.trim().length > 0 && Buffer.byteLength(s) <= 4096;
const dateKey = (iso, zone) => new Intl.DateTimeFormat('sv-SE', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
const parse = row => ({ ...row, data: JSON.parse(row.data), deps: JSON.parse(row.deps) });

// Trusted local owner interface only. Never expose these methods as model tools.
export class Brain {
  constructor(path) {
    this.db = new DatabaseSync(path);
    this.db.exec(`PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON;
      CREATE TABLE IF NOT EXISTS identity (singleton INTEGER PRIMARY KEY CHECK(singleton=1), id TEXT NOT NULL, born TEXT NOT NULL, name TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS event (seq INTEGER PRIMARY KEY, id TEXT UNIQUE NOT NULL, kind TEXT NOT NULL, scope TEXT NOT NULL, sensitivity TEXT NOT NULL, at TEXT NOT NULL, data TEXT NOT NULL, deps TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS permission (singleton INTEGER PRIMARY KEY CHECK(singleton=1), enabled INTEGER NOT NULL, remaining INTEGER NOT NULL CHECK(remaining>=0));
      CREATE TABLE IF NOT EXISTS job (id TEXT PRIMARY KEY, topic TEXT UNIQUE NOT NULL, status TEXT NOT NULL, receipt TEXT);
      CREATE TABLE IF NOT EXISTS diary (day TEXT NOT NULL, zone TEXT NOT NULL, scope TEXT NOT NULL, revision TEXT NOT NULL, body TEXT NOT NULL, deps TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY(day,zone,scope,revision));`);
    this.tx(() => {
      this.db.prepare('INSERT OR IGNORE INTO identity VALUES(1,?,?,?)').run(randomUUID(), new Date().toISOString(), 'AI Brain');
      this.db.exec('INSERT OR IGNORE INTO permission VALUES(1,0,0)');
    });
  }
  close() { this.db.close(); }
  tx(fn) {
    this.db.exec('BEGIN IMMEDIATE');
    try { const result = fn(); this.db.exec('COMMIT'); return result; }
    catch (e) { this.db.exec('ROLLBACK'); throw e; }
  }
  identity() { return this.db.prepare('SELECT id,born,name FROM identity').get(); }
  rows() { return this.db.prepare('SELECT * FROM event ORDER BY seq').all().map(parse); }
  invalid(rows) {
    const revoked = new Set(rows.filter(e => e.kind === 'withdraw').map(e => e.data.target));
    for (const e of rows) if (e.deps.some(id => revoked.has(id))) revoked.add(e.id);
    return revoked;
  }
  visible(scope, mode = 'owner') {
    valid(scopeOK(scope), 'unknown scope');
    valid(['owner','model'].includes(mode), 'unknown view');
    const rows = this.rows(), revoked = this.invalid(rows);
    return rows.filter(e => !revoked.has(e.id) && e.kind !== 'withdraw' && levels.includes(e.sensitivity) && (e.scope === 'global' || e.scope === scope) && (mode === 'owner' || e.sensitivity === 'normal'));
  }
  append(kind, scope, sensitivity, data, deps = [], id = randomUUID()) {
    valid(scopeOK(scope) && levels.includes(sensitivity), 'unknown classification');
    valid(['interaction','subjective','activity','withdraw','permission'].includes(kind), 'unknown kind');
    const rows = this.rows(), revoked = this.invalid(rows);
    valid(Array.isArray(deps) && new Set(deps).size === deps.length, 'invalid dependencies');
    for (const parent of deps) {
      const p = rows.find(e => e.id === parent);
      valid(p && !revoked.has(parent) && p.kind !== 'withdraw', 'invalid source');
      valid(p.scope === 'global' || p.scope === scope, 'cross-workspace derivation');
      valid(levels.indexOf(p.sensitivity) <= levels.indexOf(sensitivity), 'sensitivity downgrade');
    }
    const encoded = JSON.stringify(data), refs = JSON.stringify(deps);
    const existing = rows.find(e => e.id === id);
    if (existing) {
      valid(existing.kind === kind && existing.scope === scope && existing.sensitivity === sensitivity && JSON.stringify(existing.data) === encoded && JSON.stringify(existing.deps) === refs, 'idempotency conflict');
      return id;
    }
    this.db.prepare('INSERT INTO event(id,kind,scope,sensitivity,at,data,deps) VALUES(?,?,?,?,?,?,?)').run(id,kind,scope,sensitivity,new Date().toISOString(),encoded,refs);
    return id;
  }
  record({session,scope,sensitivity,text,id=randomUUID()}) {
    valid(textOK(session) && textOK(text), 'invalid interaction');
    return this.tx(() => this.append('interaction',scope,sensitivity,{session,text,source:'user_stated_interaction'},[],id));
  }
  withdraw(id, scope) {
    return this.tx(() => {
      const e = this.visible(scope).find(e => e.id === id);
      valid(e && ['interaction','subjective'].includes(e.kind), 'source unavailable');
      return this.append('withdraw',e.scope,e.sensitivity,{target:id});
    });
  }
  correct(id, scope, text) {
    valid(textOK(text), 'invalid correction');
    return this.tx(() => {
      const e = this.visible(scope).find(e => e.id === id && e.kind === 'interaction');
      valid(e, 'source unavailable');
      this.append('withdraw',e.scope,e.sensitivity,{target:id});
      return this.append('interaction',e.scope,e.sensitivity,{session:e.data.session,text,source:'user_corrected_interaction'});
    });
  }
  recall(scope, query, mode='owner') {
    valid(textOK(query), 'invalid query');
    return this.visible(scope,mode).filter(e => e.kind === 'interaction' && e.data.text.toLowerCase().includes(query.toLowerCase())).slice(-10);
  }
  chat({session,scope,sensitivity,text}) {
    // Offline fixture, not a language model. No network route is enabled.
    const id = this.record({session,scope,sensitivity,text});
    if (sensitivity !== 'normal') return {id,reply:'已仅在本地记录；未送入模型或模拟上下文。',adapter:'none'};
    return this.tx(() => {
      const previous = this.visible(scope,'model').filter(e => e.kind === 'interaction' && e.id !== id).slice(-3);
      const deps = [id,...previous.map(e => e.id)];
      const reply = previous.length ? '离线演示：我仍是同一角色。最近记录：'+previous.map(e => e.data.text).join('；') : '离线演示：我是 AI Brain。已记录这次交流。';
      const replyId = this.append('subjective',scope,'normal',{text:reply,adapter:'offline-fixture',emotion:'curious',relationship:'creator',growthCandidate:'conversation'},deps);
      return {id,reply,replyId,adapter:'offline-fixture'};
    });
  }
  state(scope) {
    const events = this.visible(scope), replies = events.filter(e => e.kind === 'subjective'), activities = events.filter(e => e.kind === 'activity');
    return {identity:this.identity(),scope,emotion:replies.at(-1)?.data.emotion ?? 'unknown',relationship:'creator (initial setting)',relationshipCandidates:replies.filter(e=>e.data.relationship).map(e=>({source:e.id,value:e.data.relationship})),interestCandidates:[...activities.map(e=>e.data.topic),...replies.filter(e=>e.data.interest).map(e=>e.data.interest)],growthCandidates:replies.map(e => ({source:e.id,label:e.data.growthCandidate})),stablePersonalityUpdates:false,opinions:replies.filter(e=>e.data.opinion).map(e=>({source:e.id,value:e.data.opinion})),preferences:replies.filter(e=>e.data.preference).map(e=>({source:e.id,value:e.data.preference}))};
  }
  permission(enabled, remaining) {
    valid(typeof enabled === 'boolean' && Number.isInteger(remaining) && remaining >= 0 && remaining <= 10, 'invalid permission');
    return this.tx(() => {
      this.db.prepare('UPDATE permission SET enabled=?,remaining=? WHERE singleton=1').run(Number(enabled),remaining);
      this.append('permission','global','normal',{enabled,remaining,tool:'bundled-reading-only'});
      return this.permissions();
    });
  }
  permissions() { return this.db.prepare('SELECT enabled,remaining FROM permission').get(); }
  jobs() { return this.db.prepare('SELECT * FROM job ORDER BY rowid').all().map(j => ({...j,receipt:j.receipt?JSON.parse(j.receipt):null})); }
  plan() {
    return this.tx(() => {
      const p = this.permissions(); if (!p.enabled || !p.remaining) return null;
      const jobs = this.jobs(); if (jobs.some(j => j.status === 'pending')) return null;
      const topic = topics.find(t => !jobs.some(j => j.topic === t)); if (!topic) return null;
      const id = randomUUID(); this.db.prepare('INSERT INTO job VALUES(?,?,?,NULL)').run(id,topic,'pending'); return {id,topic,status:'pending'};
    });
  }
  cancel(id) { return this.tx(() => this.db.prepare("UPDATE job SET status='cancelled' WHERE id=? AND status='pending'").run(id).changes === 1); }
  tick() {
    // Only bounded, repeatable local reads. Atomic receipt + event + budget; crash before commit may repeat the read but never a committed result.
    return this.tx(() => {
      const p = this.permissions(), job = this.jobs().find(j => j.status === 'pending');
      if (!job || !p.enabled || !p.remaining) return null;
      let bytes;
      try {
        valid(topics.includes(job.topic), 'unapproved resource');
        bytes = readFileSync(new URL('./reading/'+job.topic+'.txt',import.meta.url));
        valid(bytes.length > 0 && bytes.length <= 4096, 'invalid resource size');
      } catch (e) {
        this.db.prepare('UPDATE job SET status=?,receipt=? WHERE id=?').run('failed',JSON.stringify({error:'resource unavailable or invalid'}),job.id);
        return {id:job.id,status:'failed'};
      }
      const receipt = {jobId:job.id,topic:job.topic,tool:'bundled-reading-only',bytes:bytes.length,sha256:digest(bytes),excerpt:bytes.toString('utf8'),reflection:'本次实际阅读提供了一个兴趣候选；尚不能证明稳定兴趣。'};
      this.append('activity','global','normal',receipt,[], 'activity:'+job.id);
      this.db.prepare('UPDATE job SET status=?,receipt=? WHERE id=?').run('completed',JSON.stringify(receipt),job.id);
      this.db.exec('UPDATE permission SET remaining=remaining-1 WHERE singleton=1');
      return receipt;
    });
  }
  journal(day,zone,scope) {
    valid(typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day) && dateKey(day+'T12:00:00Z','UTC') === day,'invalid day');
    valid(scopeOK(scope),'unknown scope'); dateKey(new Date().toISOString(),zone); valid(typeof zone === 'string' && zone.length>0,'invalid zone');
    return this.tx(() => {
      const events = this.visible(scope).filter(e => ['interaction','activity','subjective'].includes(e.kind) && dateKey(e.at,zone) === day);
      const deps = events.map(e => e.id), revision = digest(JSON.stringify(deps));
      const body = {facts:events.filter(e => e.kind !== 'subjective').map(e => ({id:e.id,kind:e.kind,text:e.kind==='interaction'?e.data.text:e.data.topic+'（实际阅读）'})),subjective:events.length?'今天的记录让我有材料可以回顾。对创造者和新发现的理解仍在形成。':'今天没有记录到互动或自主活动。',reflections:events.filter(e=>e.kind==='subjective'||e.kind==='activity').map(e=>({source:e.id,kind:'subjective',text:e.kind==='activity'?e.data.reflection:e.data.text,emotion:e.data.emotion??'unknown',relationship:e.data.relationship??null,adapter:e.data.adapter??'host-template'})),source:'offline-template',sensitivity:levels[Math.max(0,...events.map(e => levels.indexOf(e.sensitivity)))]};
      this.db.prepare('INSERT OR IGNORE INTO diary VALUES(?,?,?,?,?,?,?)').run(day,zone,scope,revision,JSON.stringify(body),JSON.stringify(deps),new Date().toISOString());
      return {day,zone,scope,revision,...body};
    });
  }
  journalHistory(day,zone,scope) {
    valid(scopeOK(scope),'unknown scope'); const visible = new Set(this.visible(scope).map(e => e.id));
    return this.db.prepare('SELECT * FROM diary WHERE day=? AND zone=? AND scope=? ORDER BY at').all(day,zone,scope).map(row => {const valid=JSON.parse(row.deps).every(id=>visible.has(id));return {revision:row.revision,at:row.at,valid,...(valid?{body:JSON.parse(row.body)}:{})}});
  }
}
