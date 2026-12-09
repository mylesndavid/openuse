import React from 'react';
import { AbsoluteFill, Sequence, useCurrentFrame, interpolate, spring, Easing, delayRender, continueRender } from 'remotion';
import { loadFont } from '@remotion/google-fonts/Geist';
import { loadFont as loadMono } from '@remotion/google-fonts/GeistMono';
import { P } from './icons.js';
import { DEVIN_MARK, CAPY_MARK, DEVIN_WORD, CAPY_WORD } from './brand.js';
import { Img, staticFile, Audio } from 'remotion';

const { fontFamily: SANS } = loadFont('normal', { weights: ['400', '500', '600', '700'] });
const { fontFamily: MONO } = loadMono('normal', { weights: ['400', '500'] });

const FPS = 30;
const C = {
  bg: '#06070a', panel: '#0e1015', panel2: '#14171f', line: 'rgba(255,255,255,0.08)', line2: 'rgba(255,255,255,0.14)',
  text: '#f4f6fb', mute: 'rgba(244,246,251,0.56)', faint: 'rgba(244,246,251,0.32)', acc: '#3d5cff', accHi: '#7d93ff',
};
const EASE = Easing.bezier(0.23, 1, 0.32, 1);
const IO = Easing.bezier(0.65, 0, 0.35, 1);
const lerp = (f, a, b, x, y, ease = EASE) => interpolate(f, [a, b], [x, y], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: ease });
const sp = (f, d = 0, config = { damping: 200 }) => spring({ frame: f - d, fps: FPS, config });
const pop = (f, d = 0) => spring({ frame: f - d, fps: FPS, config: { damping: 13, stiffness: 160, mass: 0.8 } });

// piecewise eased path: keys = [[frame, x, y], ...]
function track(f, keys) {
  if (f <= keys[0][0]) return [keys[0][1], keys[0][2]];
  for (let i = 1; i < keys.length; i++) {
    const [f1, x1, y1] = keys[i], [f0, x0, y0] = keys[i - 1];
    if (f <= f1) { const t = IO((f - f0) / Math.max(1, f1 - f0)); return [x0 + (x1 - x0) * t, y0 + (y1 - y0) * t]; }
  }
  const l = keys[keys.length - 1]; return [l[1], l[2]];
}
const pressAt = (f, clicks) => clicks.some((c) => f >= c && f < c + 5);

// ---------- shared pieces
const Logo = ({ name, size = 64, color }) => (
  <svg width={size} height={size} viewBox="0 0 24 24"><path d={P[name]} fill={color} /></svg>
);

const SvgHtml = ({ html, size, color }) => <div style={{ width: size, height: size, color, lineHeight: 0 }} dangerouslySetInnerHTML={{ __html: html.replace('<svg', `<svg width="${size}" height="${size}"`) }} />;
const AgentMark = ({ id, size = 40, radius }) => {
  const r = radius ?? size * 0.26;
  if (id === 'grokbot') return <Img src={staticFile('agents/grokbot.png')} style={{ width: size, height: size, borderRadius: r, flex: 'none', display: 'block' }} />;
  if (id === 'devin') return <div style={{ width: size, height: size, borderRadius: r, background: '#fff', display: 'grid', placeItems: 'center', flex: 'none' }}><SvgHtml html={DEVIN_MARK} size={size * 0.6} color="#000" /></div>;
  if (id === 'capy') return <div style={{ width: size, height: size, borderRadius: r, background: '#000', boxShadow: 'inset 0 0 0 1px rgba(255,255,255,.12)', display: 'grid', placeItems: 'center', flex: 'none' }}><SvgHtml html={CAPY_MARK} size={size * 0.7} /></div>;
  const col = { claude: '#D97757', openai: '#f4f6fb', cursor: '#f4f6fb', googlegemini: '#8E75B2' }[id];
  return <div style={{ width: size, height: size, borderRadius: r, background: '#1d2029', display: 'grid', placeItems: 'center', flex: 'none' }}><Logo name={id} size={size * 0.56} color={col} /></div>;
};

const Backdrop = () => {
  const f = useCurrentFrame();
  const beam = 0; // no beam: the whole film stays on the intro's plain dark ground
  const sway = Math.sin(f / 70) * 18;
  return (
    <AbsoluteFill style={{ background: C.bg, overflow: 'hidden' }}>
      <div style={{ position: 'absolute', left: 1430 + sway, top: -200, width: 4, height: 1500, background: '#fff', opacity: beam, boxShadow: `0 0 30px 8px rgba(160,180,255,${0.9 * beam}), 0 0 140px 50px rgba(61,92,255,${0.55 * beam}), 0 0 420px 160px rgba(61,92,255,${0.22 * beam})`, filter: 'blur(1px)' }} />
      <div style={{ position: 'absolute', left: 1430 + sway - 700, top: 760, width: 1400, height: 700, borderRadius: '50%', background: `radial-gradient(closest-side, rgba(110,135,255,${0.38 * beam}), rgba(61,92,255,${0.12 * beam}) 55%, transparent)` }} />
      <div style={{ position: 'absolute', left: -300, top: -400, width: 1300, height: 1000, borderRadius: '50%', background: `radial-gradient(closest-side, rgba(61,92,255,${0.1 * beam}), transparent)` }} />
      <AbsoluteFill style={{ opacity: 0.08, backgroundImage: `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='220' height='220'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.85' numOctaves='2' seed='${f % 8}'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E")` }} />
    </AbsoluteFill>
  );
};

const Words = ({ text, start = 0, size = 120, accent = [], weight = 600, color = C.text, out }) => {
  const f = useCurrentFrame();
  const words = text.split(' ');
  const o = out ? lerp(f, out, out + 10, 1, 0) : 1;
  const oy = out ? lerp(f, out, out + 12, 0, -40) : 0;
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: `0 ${size * 0.26}px`, font: `${weight} ${size}px/1.02 ${SANS}`, letterSpacing: '-0.045em', color, opacity: o, transform: `translateY(${oy}px)`, maxWidth: 1600, textAlign: 'center' }}>
      {words.map((w, i) => {
        const p = sp(f, start + i * 4);
        return (
          <span key={i} style={{ display: 'inline-block', opacity: p, transform: `translateY(${(1 - p) * 50}px)`, filter: `blur(${(1 - p) * 14}px)`, color: accent.includes(w.replace(/[.,]/g, '')) ? C.acc : undefined }}>{w}</span>
        );
      })}
    </div>
  );
};

const Cursor = ({ x, y, tag, press, user, scale = 1 }) => (
  <div style={{ position: 'absolute', left: x, top: y, zIndex: 50, pointerEvents: 'none', transform: `scale(${scale})`, transformOrigin: '0 0' }}>
    <svg width="34" height="34" viewBox="0 0 24 24" style={{ transform: `scale(${press ? 0.82 : 1})`, transformOrigin: '3px 3px', filter: 'drop-shadow(0 4px 10px rgba(0,0,0,.45))' }}>
      <path d="M4 2.5l15 9.2-6.6 1.4L9 19.7z" fill={user ? '#fff' : '#0b0d12'} stroke={user ? '#0b0d12' : '#fff'} strokeWidth="1.5" strokeLinejoin="round" />
    </svg>
    {tag && (
      <div style={{ position: 'absolute', left: 26, top: 30, padding: '6px 12px', borderRadius: 9, background: C.acc, color: '#fff', font: `500 19px ${SANS}`, whiteSpace: 'nowrap', boxShadow: '0 8px 24px rgba(61,92,255,.45)', display: 'flex', alignItems: 'center', gap: 8 }}>{tag}</div>
    )}
    {press && <div style={{ position: 'absolute', left: -14, top: -14, width: 34, height: 34, borderRadius: '50%', border: `2px solid ${user ? '#fff' : C.accHi}`, opacity: 0.8 }} />}
  </div>
);

const Window = ({ w, h, children, title, style, light }) => (
  <div style={{ position: 'absolute', width: w, height: h, borderRadius: 18, overflow: 'hidden', background: light ? '#fbfcfd' : C.panel, boxShadow: `0 0 0 1px ${light ? 'rgba(255,255,255,.5)' : C.line2}, 0 50px 120px -30px rgba(0,0,0,.8), 0 0 0 0.5px rgba(0,0,0,.6)`, ...style }}>
    <div style={{ height: 48, display: 'flex', alignItems: 'center', gap: 9, padding: '0 18px', borderBottom: `1px solid ${light ? '#e6e9ef' : C.line}`, background: light ? '#f3f5f8' : C.panel2 }}>
      {['#ff5f57', '#febc2e', '#28c840'].map((c) => <i key={c} style={{ width: 13, height: 13, borderRadius: 7, background: c, display: 'block' }} />)}
      {title}
    </div>
    <div style={{ position: 'relative', height: h - 48 }}>{children}</div>
  </div>
);

const Fade = ({ dur, children, inF = 10, outF = 10, zoomOut = 1.04 }) => {
  const f = useCurrentFrame();
  const o = Math.min(lerp(f, 0, inF, 0, 1), lerp(f, dur - outF, dur, 1, 0));
  const s = lerp(f, dur - outF, dur, 1, zoomOut);
  return <AbsoluteFill style={{ opacity: o, transform: `scale(${s})` }}>{children}</AbsoluteFill>;
};

const Switch = ({ on, w = 200, h = 110 }) => {
  const k = h - 16;
  return (
    <div style={{ position: 'relative', width: w, height: h, borderRadius: h, background: on > 0.5 ? C.acc : '#2a2e38', boxShadow: on > 0.5 ? `inset 0 2px 8px rgba(0,0,30,.4), 0 0 60px rgba(61,92,255,${0.55 * on})` : 'inset 0 2px 8px rgba(0,0,0,.5)' }}>
      <div style={{ position: 'absolute', top: 8, left: 8 + (w - k - 16) * on, width: k, height: k, borderRadius: '50%', background: 'radial-gradient(circle at 35% 30%, #fff, #eef1f6 60%, #d7dce5)', boxShadow: '0 6px 16px rgba(0,0,0,.35)' }} />
    </div>
  );
};

// ---------- S1: intro

// ---------- S2: the app, switch on
const AppScene = () => {
  const f = useCurrentFrame();
  const enter = sp(f, 0, { damping: 22, stiffness: 90 });
  const clickF = 58;
  const on = f < clickF ? 0 : pop(f, clickF);
  const [cx, cy] = track(f, [[0, 1250, 820], [22, 1250, 820], [54, 1000, 312], [70, 1000, 312], [110, 1150, 560]]);
  const row = sp(f, 82);
  const sidebar = ['This Mac', 'Agents', 'Activity', 'Settings'];
  const exitS = lerp(f, 108, 120, 1, 0.82), exitX = lerp(f, 108, 120, 0, -330), exitO = lerp(f, 108, 120, 1, 0.45);
  return (
    <AbsoluteFill style={{ perspective: 2200 }}>
      <div style={{ position: 'absolute', left: 370, top: 190, transform: `translateX(${exitX}px) translateY(${(1 - enter) * 160}px) rotateX(${(1 - enter) * 22}deg) scale(${exitS * (0.92 + enter * 0.08)})`, opacity: Math.min(enter * 1.4, 1) * exitO, transformOrigin: '50% 100%' }}>
        <Window w={1180} h={700}>
          <div style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: 240, borderRight: `1px solid ${C.line}`, padding: '22px 16px', background: '#0b0d11' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, font: `600 21px ${SANS}`, color: C.text, marginBottom: 28, paddingLeft: 6 }}>
              <div style={{ width: 40, height: 23, borderRadius: 12, background: C.acc, position: 'relative' }}><div style={{ position: 'absolute', right: 3, top: 3, width: 17, height: 17, borderRadius: 9, background: '#fff' }} /></div>openuse
            </div>
            {sidebar.map((s, i) => (
              <div key={s} style={{ padding: '11px 12px', borderRadius: 10, marginBottom: 4, font: `500 18px ${SANS}`, color: i === 0 ? C.text : C.mute, background: i === 0 ? 'rgba(255,255,255,.06)' : 'none' }}>{s}</div>
            ))}
          </div>
          <div style={{ position: 'absolute', left: 280, top: 34, font: `600 38px ${SANS}`, letterSpacing: '-0.03em', color: C.text }}>This Mac</div>
          <div style={{ position: 'absolute', left: 280, top: 86, font: `400 17px ${MONO}`, color: C.faint }}>Alex’s MacBook Pro · macOS 26</div>
          <div style={{ position: 'absolute', left: 280, top: 136, width: 860, height: 250, borderRadius: 18, background: C.panel2, boxShadow: `0 0 0 ${1 + on}px ${on > 0.5 ? 'rgba(61,92,255,.8)' : C.line}, 0 0 ${80 * on}px rgba(61,92,255,${0.25 * on})` }}>
            <div style={{ position: 'absolute', left: 36, top: 36, font: `500 15px ${MONO}`, letterSpacing: '.1em', color: C.faint }}>USE</div>
            <div style={{ position: 'absolute', left: 36, top: 68, font: `600 64px ${SANS}`, letterSpacing: '-0.04em', color: on > 0.5 ? C.text : C.mute }}>{on > 0.5 ? 'On' : 'Off'}</div>
            <div style={{ position: 'absolute', left: 36, top: 160, font: `400 20px ${SANS}`, color: C.mute, width: 480 }}>{on > 0.5 ? 'Agents can see your screen, click and type.' : 'Agents can’t see or touch this Mac.'}</div>
            <div style={{ position: 'absolute', left: 620, top: 70 }}><Switch on={Math.min(1, Math.max(0, on))} /></div>
          </div>
          <div style={{ position: 'absolute', left: 280, top: 420, font: `500 15px ${MONO}`, letterSpacing: '.1em', color: C.faint }}>CONNECTED AGENTS</div>
          {[['devin', 'Devin', 'us-east'], ['capy', 'Capy', 'eu-west'], ['openai', 'ChatGPT', 'cloud']].map(([id, n, where], i) => {
            const r = sp(f, 76 + i * 8);
            return (
              <div key={id} style={{ position: 'absolute', left: 280, top: 452 + i * 64, width: 860, height: 56, borderRadius: 13, background: C.panel2, boxShadow: `0 0 0 1px ${C.line}`, display: 'flex', alignItems: 'center', gap: 14, padding: '0 16px', opacity: r, transform: `translateY(${(1 - r) * 18}px)` }}>
                <AgentMark id={id} size={34} />
                <div style={{ font: `500 19px ${SANS}`, color: C.text }}>{n}</div>
                <div style={{ font: `400 15px ${MONO}`, color: C.faint }}>remote · {where}</div>
                <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 10, font: `500 15px ${MONO}`, color: C.accHi }}>
                  <span style={{ width: 8, height: 8, borderRadius: 4, background: C.accHi, boxShadow: `0 0 ${10 + 6 * Math.sin(f / 4 + i)}px ${C.acc}` }} />connected
                </div>
              </div>
            );
          })}
          <Cursor x={cx} y={cy} user press={pressAt(f, [clickF - 2])} />
        </Window>
      </div>
    </AbsoluteFill>
  );
};

// ---------- S3: remote agents -> openuse.sh -> your Mac
const qb = (p, t) => { const [a, b, c] = p, u = 1 - t; return [u * u * a[0] + 2 * u * t * b[0] + t * t * c[0], u * u * a[1] + 2 * u * t * b[1] + t * t * c[1]]; };
const REMOTE = [['devin', 'Devin', 'us-east-1'], ['capy', 'Capy', 'eu-west-2'], ['openai', 'ChatGPT', 'cloud']];
const RemoteScene = () => {
  const f = useCurrentFrame();
  const HUB = [905, 560], MAC = [1210, 560];
  const cards = REMOTE.map((_, i) => [150, 250 + i * 215]);
  const legs = cards.map(([x, y]) => [[x + 500, y + 80], [780, y + 80], HUB]);
  const trunk = [HUB, [1060, 560], MAC];
  return (
    <AbsoluteFill>
      <div style={{ position: 'absolute', top: 70, width: '100%', display: 'flex', justifyContent: 'center' }}><Words text="From anywhere, to your Mac." size={76} start={0} accent={['anywhere,']} /></div>
      <svg width="1920" height="1080" style={{ position: 'absolute', inset: 0 }}>
        <defs><filter id="glow"><feGaussianBlur stdDeviation="4" /></filter></defs>
        {[...legs.map((p, i) => [p, 18 + i * 6]), [trunk, 40]].map(([p, st], i) => {
          const d = `M${p[0][0]} ${p[0][1]} Q${p[1][0]} ${p[1][1]} ${p[2][0]} ${p[2][1]}`, draw = lerp(f, st, st + 22, 0, 1);
          return (
            <g key={i}>
              <path d={d} pathLength="1" fill="none" stroke="rgba(61,92,255,.35)" strokeWidth="6" filter="url(#glow)" strokeDasharray="1" strokeDashoffset={1 - draw} />
              <path d={d} pathLength="1" fill="none" stroke="#8196ff" strokeWidth="2" strokeDasharray="1" strokeDashoffset={1 - draw} />
              {f > st + 22 && [0, 0.33, 0.66].map((k) => { const [x, y] = qb(p, ((f - st) / 34 + k) % 1); return <circle key={k} cx={x} cy={y} r="5" fill="#fff" style={{ filter: 'drop-shadow(0 0 8px #8196ff)' }} />; })}
            </g>
          );
        })}
      </svg>
      {REMOTE.map(([id, n, where], i) => {
        const p = pop(f, 4 + i * 6), [x, y] = cards[i], ok = f > 46 + i * 7;
        return (
          <div key={id} style={{ position: 'absolute', left: x, top: y, width: 500, height: 160, borderRadius: 20, background: 'linear-gradient(180deg,#151821,#0e1015)', boxShadow: `0 0 0 1px ${ok ? 'rgba(129,150,255,.45)' : C.line2}, 0 30px 60px -20px rgba(0,0,0,.8)`, padding: 24, opacity: Math.min(1, p * 1.4), transform: `translateX(${(1 - p) * -80}px)` }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
              <AgentMark id={id} size={44} />
              <div style={{ font: `600 25px ${SANS}`, color: C.text }}>{n}</div>
              <div style={{ marginLeft: 'auto', font: `500 14px ${MONO}`, color: C.faint, padding: '6px 10px', borderRadius: 8, boxShadow: `inset 0 0 0 1px ${C.line2}` }}>☁ {where}</div>
            </div>
            <div style={{ marginTop: 26, font: `500 18px ${MONO}`, color: ok ? C.accHi : C.mute }}>{ok ? '● connected · Alex’s MacBook Pro' : '○ connecting to openuse.sh…'}</div>
          </div>
        );
      })}
      <div style={{ position: 'absolute', left: HUB[0] - 95, top: HUB[1] - 34, width: 190, height: 68, borderRadius: 34, background: '#0b0d12', boxShadow: `0 0 0 1px rgba(129,150,255,.6), 0 0 ${40 * lerp(f, 30, 50, 0, 1)}px rgba(61,92,255,.6)`, display: 'grid', placeItems: 'center', font: `500 21px ${MONO}`, color: C.text, opacity: lerp(f, 12, 24, 0, 1), transform: `scale(${0.8 + 0.2 * sp(f, 12)})` }}>openuse.sh</div>
      {(() => {
        const p = sp(f, 8, { damping: 20, stiffness: 90 }), lit = lerp(f, 58, 72, 0, 1);
        return (
          <div style={{ position: 'absolute', left: MAC[0], top: 330, opacity: p, transform: `translateX(${(1 - p) * 100}px)` }}>
            <div style={{ width: 600, height: 380, borderRadius: '22px 22px 0 0', background: '#1a1d24', padding: 14, boxShadow: `0 0 0 1px ${C.line2}, 0 0 ${120 * lit}px rgba(61,92,255,${0.35 * lit})` }}>
              <div style={{ position: 'relative', width: '100%', height: '100%', borderRadius: 10, background: 'linear-gradient(160deg,#0f1530,#07080b)', overflow: 'hidden', display: 'grid', placeItems: 'center' }}>
                <div style={{ textAlign: 'center' }}>
                  <div style={{ display: 'inline-block', transform: 'scale(.62)' }}><Switch on={lit} /></div>
                  <div style={{ font: `600 30px ${SANS}`, color: C.text, marginTop: 4 }}>{lit > 0.5 ? '3 agents connected' : 'Use is on'}</div>
                  <div style={{ font: `400 16px ${MONO}`, color: C.faint, marginTop: 8 }}>open use · this mac</div>
                </div>
              </div>
            </div>
            <div style={{ width: 680, height: 22, marginLeft: -40, borderRadius: '0 0 18px 18px', background: 'linear-gradient(180deg,#2a2e37,#14161b)', boxShadow: `0 0 0 1px ${C.line}` }} />
            <div style={{ marginTop: 26, textAlign: 'center', font: `500 18px ${MONO}`, color: C.mute }}>Alex’s MacBook Pro · at home</div>
          </div>
        );
      })()}
    </AbsoluteFill>
  );
};

// ---------- S4: Devin session in the cloud
const TOOLCALLS = [
  ['browser_open', 'bellwether.example/reserve'],
  ['browser_snapshot', '42 elements'],
  ['browser_click', '“Fri 13”'],
  ['browser_click', '“7:00 PM”'],
  ['browser_type', '“Alex Kim”'],
];
const ChatScene = () => {
  const f = useCurrentFrame();
  const enter = sp(f, 0, { damping: 24, stiffness: 110 });
  const prompt = 'Book a table for 2 at Bellwether, Friday 7pm';
  const typed = prompt.slice(0, Math.floor(lerp(f, 10, 48, 0, prompt.length, Easing.linear)));
  const reply = sp(f, 54);
  const exit = lerp(f, 124, 136, 0, 1, Easing.bezier(0.7, 0, 0.84, 0));
  return (
    <AbsoluteFill>
      <div style={{ position: 'absolute', left: 400, top: 170, transform: `translateY(${(1 - enter) * 120}px) scale(${1 + exit * 0.6})`, opacity: Math.min(1, enter * 1.5) * (1 - exit), transformOrigin: '50% 80%' }}>
        <Window w={1120} h={720} title={<div style={{ marginLeft: 16, display: 'flex', alignItems: 'center', gap: 12, font: `500 17px ${SANS}`, color: C.mute }}><AgentMark id="devin" size={24} />Devin<span style={{ font: `500 14px ${MONO}`, color: C.faint }}>☁ cloud session</span></div>}>
          <div style={{ padding: '34px 40px', display: 'flex', flexDirection: 'column', gap: 22 }}>
            <div style={{ alignSelf: 'flex-end', maxWidth: 640, padding: '16px 22px', borderRadius: '20px 20px 6px 20px', background: C.acc, color: '#fff', font: `500 24px/1.4 ${SANS}`, minHeight: 66 }}>{typed}{f < 50 && <span style={{ opacity: f % 14 < 7 ? 1 : 0 }}>▍</span>}</div>
            <div style={{ display: 'flex', gap: 16, opacity: reply, transform: `translateY(${(1 - reply) * 14}px)` }}>
              <AgentMark id="devin" size={40} />
              <div style={{ flex: 1 }}>
                <div style={{ font: `400 23px/1.5 ${SANS}`, color: C.text, marginBottom: 16 }}>On it. Using <b style={{ color: C.accHi, fontWeight: 600 }}>openuse</b> on Alex’s MacBook Pro.</div>
                <div style={{ borderRadius: 14, background: '#0a0b0f', boxShadow: `inset 0 0 0 1px ${C.line}`, padding: '14px 20px', font: `400 20px/1.85 ${MONO}` }}>
                  {TOOLCALLS.map(([t, a], i) => {
                    const st = 62 + i * 10, p = sp(f, st);
                    if (f < st) return null;
                    const done = f > st + 8;
                    return (
                      <div key={t + i} style={{ opacity: p, transform: `translateX(${(1 - p) * -14}px)`, display: 'flex', gap: 14 }}>
                        <span style={{ color: done ? C.accHi : C.faint }}>{done ? '●' : '○'}</span><span style={{ color: C.mute }}>open-use</span><span style={{ color: C.text }}>{t}</span><span style={{ color: C.faint }}>{a}</span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        </Window>
      </div>
    </AbsoluteFill>
  );
};

// ---------- S4: browser, agent at work
const Chip = ({ x, y, w, h, label, sub, on, f, at }) => {
  const b = on ? pop(f, at) : 0;
  return (
    <div style={{ position: 'absolute', left: x, top: y, width: w, height: h, borderRadius: 14, display: 'grid', placeItems: 'center', textAlign: 'center', background: on ? '#0b0d12' : '#fff', color: on ? '#fff' : '#0b0d12', boxShadow: on ? '0 10px 30px -10px rgba(11,13,18,.5)' : 'inset 0 0 0 1.5px #dfe3ea', transform: `scale(${1 + Math.sin(Math.min(1, b) * Math.PI) * 0.06})`, font: `600 24px ${SANS}`, lineHeight: 1.1 }}>
      <div>{label}{sub && <div style={{ font: `500 15px ${MONO}`, opacity: 0.6, marginTop: 4 }}>{sub}</div>}</div>
    </div>
  );
};
const BrowserScene = () => {
  const f = useCurrentFrame();
  const enter = sp(f, 0, { damping: 26, stiffness: 120 });
  const K = { fri: 24, time: 50, two: 74, name: 98, btn: 146 };
  const [cx, cy] = track(f, [[0, 1350, 800], [8, 1350, 800], [22, 1016, 222], [30, 1016, 222], [48, 1016, 364], [56, 1016, 364], [72, 892, 494], [80, 892, 494], [96, 900, 624], [136, 900, 624], [144, 1120, 736], [180, 1120, 736]]);
  const name = 'Alex Kim'.slice(0, Math.floor(lerp(f, 102, 128, 0, 8, Easing.linear)));
  const caption = f < K.fri ? 'Picking a date' : f < K.time ? 'Choosing 7:00 PM' : f < K.two ? 'Party of 2' : f < K.btn - 10 ? 'Typing name' : f < 154 ? 'Reserving' : 'Done — table booked';
  const confirm = pop(f, 156);
  const cam = lerp(f, 0, 50, 1, 1.13, IO) * lerp(f, 150, 175, 1, 1 / 1.13, IO);
  const days = [['Thu', '12'], ['Fri', '13'], ['Sat', '14'], ['Sun', '15']], times = ['6:30', '7:00', '7:30', '8:00'];
  return (
    <AbsoluteFill style={{ perspective: 2400 }}>
      <div style={{ position: 'absolute', left: 180, top: 90, transform: `scale(${(0.78 + enter * 0.12) * cam}) rotateX(${(1 - enter) * 10}deg)`, transformOrigin: '58% 52%', opacity: Math.min(1, enter * 1.6) }}>
        <Window w={1560} h={900} light title={<div style={{ marginLeft: 22, flex: 1, maxWidth: 560, height: 30, borderRadius: 8, background: '#fff', boxShadow: 'inset 0 0 0 1px #e3e7ee', font: `400 15px/30px ${MONO}`, color: '#6b7280', padding: '0 12px' }}>bellwether.example/reserve</div>}>
          <div style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: 640, background: 'linear-gradient(160deg,#101a3d,#0b0d12 70%)', overflow: 'hidden' }}>
            {[0, 1, 2].map((i) => <div key={i} style={{ position: 'absolute', left: 110 + i * 150, top: 470 + (i % 2) * 90, width: 220, height: 220, borderRadius: '50%', boxShadow: 'inset 0 0 0 2px rgba(255,255,255,.12), 0 30px 60px rgba(0,0,0,.4)', background: 'radial-gradient(circle at 40% 35%, rgba(255,255,255,.14), rgba(255,255,255,.02) 70%)' }} />)}
            <div style={{ position: 'absolute', left: 64, top: 80, font: `400 104px/1 Georgia, 'Times New Roman', serif`, color: '#fff', letterSpacing: '-0.03em' }}>Bellwether</div>
            <div style={{ position: 'absolute', left: 68, top: 206, font: `500 17px ${MONO}`, letterSpacing: '.12em', color: 'rgba(255,255,255,.55)' }}>SEASONAL KITCHEN · TABLES FOR TONIGHT</div>
          </div>
          {[['DATE', 150], ['TIME', 302], ['GUESTS', 432], ['NAME', 562]].map(([l, y]) => <div key={l} style={{ position: 'absolute', left: 760, top: y - 6, font: `500 15px ${MONO}`, letterSpacing: '.12em', color: '#6b7280' }}>{l}</div>)}
          {days.map(([d, n], i) => <Chip key={d} f={f} at={K.fri} x={760 + i * 176} y={180} w={160} h={84} label={d} sub={n} on={i === 1 && f >= K.fri} />)}
          {times.map((t, i) => <Chip key={t} f={f} at={K.time} x={760 + i * 176} y={332} w={160} h={64} label={t} on={i === 1 && f >= K.time} />)}
          {[1, 2, 3, 4].map((g, i) => <Chip key={g} f={f} at={K.two} x={760 + i * 92} y={462} w={80} h={64} label={g} on={g === 2 && f >= K.two} />)}
          <div style={{ position: 'absolute', left: 760, top: 592, width: 720, height: 64, borderRadius: 14, background: '#fff', boxShadow: f >= K.name && f < K.btn ? `inset 0 0 0 2px ${C.acc}, 0 0 0 5px rgba(61,92,255,.15)` : 'inset 0 0 0 1.5px #dfe3ea', font: `500 24px/64px ${SANS}`, color: '#0b0d12', padding: '0 20px' }}>
            {name}{f >= K.name && f < K.btn && <span style={{ display: 'inline-block', width: 2, height: 28, background: C.acc, verticalAlign: -5, marginLeft: 2, opacity: f % 14 < 7 ? 1 : 0 }} />}
          </div>
          <div style={{ position: 'absolute', left: 760, top: 700, width: 720, height: 76, borderRadius: 16, background: C.acc, color: '#fff', display: 'grid', placeItems: 'center', font: `600 25px ${SANS}`, transform: `scale(${pressAt(f, [K.btn]) ? 0.97 : 1})`, boxShadow: '0 18px 40px -16px rgba(61,92,255,.8)' }}>Reserve table</div>
          {confirm > 0.01 && (
            <AbsoluteFill style={{ background: `rgba(11,13,18,${0.35 * Math.min(1, confirm)})`, alignItems: 'center', justifyContent: 'center' }}>
              <div style={{ width: 620, padding: '48px 50px', borderRadius: 26, background: '#fff', transform: `scale(${0.85 + 0.15 * confirm}) translateY(${(1 - confirm) * 40}px)`, opacity: Math.min(1, confirm * 1.5), boxShadow: '0 50px 100px -30px rgba(0,0,0,.5)', textAlign: 'center' }}>
                <div style={{ width: 84, height: 84, borderRadius: 42, background: C.acc, margin: '0 auto 24px', display: 'grid', placeItems: 'center' }}>
                  <svg width="44" height="44" viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" strokeDasharray="24" strokeDashoffset={24 * (1 - lerp(f, 160, 176, 0, 1))} /></svg>
                </div>
                <div style={{ font: `600 46px ${SANS}`, letterSpacing: '-0.03em', color: '#0b0d12' }}>You’re booked</div>
                <div style={{ font: `400 23px ${SANS}`, color: '#3a404c', marginTop: 10 }}>Friday 13 · 7:00 PM · 2 guests</div>
              </div>
            </AbsoluteFill>
          )}
          <Cursor x={cx} y={cy} tag="Devin · cloud" press={pressAt(f, [K.fri, K.time, K.two, K.name, K.btn])} />
        </Window>
      </div>
      <div style={{ position: 'absolute', left: '50%', top: 40, transform: `translateX(-50%) translateY(${(1 - enter) * -30}px)`, opacity: enter, display: 'flex', alignItems: 'center', gap: 14, padding: '14px 24px 14px 18px', borderRadius: 999, background: 'rgba(14,16,21,.92)', boxShadow: `0 0 0 1px ${C.line2}, 0 20px 50px rgba(0,0,0,.5)`, font: `500 22px ${SANS}`, color: C.text, whiteSpace: 'nowrap' }}>
        <AgentMark id="devin" size={30} radius={8} />Devin<span style={{ color: C.faint, font: `500 16px ${MONO}` }}>☁ remote</span><span style={{ color: C.mute }}>{caption}</span>
        <span style={{ font: `500 16px ${MONO}`, color: C.faint, paddingLeft: 14, borderLeft: `1px solid ${C.line2}` }}>⌘⇧esc to stop</span>
      </div>
    </AbsoluteFill>
  );
};

// ---------- S5: any agent
const AGENTS = [['devin', 'Devin'], ['capy', 'Capy'], ['openai', 'ChatGPT'], ['claude', 'Claude'], ['cursor', 'Cursor'], ['googlegemini', 'Gemini']];
const AgentsScene = () => {
  const f = useCurrentFrame();
  const url = 'https://openuse.sh/mcp';
  const typed = url.slice(0, Math.floor(lerp(f, 38, 62, 0, url.length, Easing.linear)));
  return (
    <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center', flexDirection: 'column', gap: 60 }}>
      <Words text="Every agent can use your computer." size={100} start={0} accent={['use']} />
      <div style={{ display: 'flex', gap: 28 }}>
        {AGENTS.map(([id, n], i) => {
          const p = pop(f, 10 + i * 4);
          return (
            <div key={id} style={{ textAlign: 'center', transform: `translateY(${(1 - p) * 80 + Math.sin((f + i * 9) / 14) * 6}px) scale(${0.6 + 0.4 * p})`, opacity: Math.min(1, p * 1.5) }}>
              <div style={{ width: 150, height: 150, borderRadius: 36, background: 'linear-gradient(180deg,#191c25,#101218)', boxShadow: `0 0 0 1px ${C.line2}, 0 30px 60px -20px rgba(0,0,0,.8), inset 0 1px 0 rgba(255,255,255,.08)`, display: 'grid', placeItems: 'center' }}>
                <AgentMark id={id} size={84} radius={22} />
              </div>
              <div style={{ marginTop: 16, font: `500 21px ${SANS}`, color: C.mute }}>{n}</div>
            </div>
          );
        })}
      </div>
      <div style={{ font: `500 22px ${MONO}`, color: C.faint, marginTop: -20, opacity: lerp(f, 30, 40, 0, 1) }}>+ every other agent that speaks MCP</div>
      <div style={{ font: `500 34px ${MONO}`, color: C.text, padding: '18px 30px', borderRadius: 16, background: 'rgba(61,92,255,.12)', boxShadow: 'inset 0 0 0 1px rgba(61,92,255,.5)', minWidth: 560, textAlign: 'center', opacity: lerp(f, 32, 40, 0, 1) }}>
        {typed}<span style={{ opacity: f % 14 < 7 ? 1 : 0, color: C.accHi }}>▍</span>
      </div>
    </AbsoluteFill>
  );
};

// ---------- S6: kill switch
const KillScene = () => {
  const f = useCurrentFrame();
  const hit = 30;
  const down = f >= hit && f < hit + 8 ? 1 : f >= hit + 8 ? lerp(f, hit + 8, hit + 16, 1, 0) : 0;
  const flash = lerp(f, hit, hit + 3, 0, 1, Easing.linear) * lerp(f, hit + 3, hit + 20, 1, 0);
  return (
    <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center', flexDirection: 'column', gap: 70 }}>
      <div style={{ display: 'flex', gap: 28 }}>
        {['⌘', '⇧', 'esc'].map((k, i) => {
          const p = pop(f, i * 4);
          return (
            <div key={k} style={{ width: 190, height: 190, borderRadius: 34, background: 'linear-gradient(180deg,#22252e,#15171d)', boxShadow: `0 0 0 1px ${C.line2}, 0 ${18 - down * 14}px 0 #0a0b0e, 0 ${40 - down * 30}px 60px rgba(0,0,0,.6), inset 0 1px 0 rgba(255,255,255,.1)`, display: 'grid', placeItems: 'center', font: `500 ${k === 'esc' ? 54 : 78}px ${SANS}`, color: C.text, transform: `translateY(${(1 - p) * 60 + down * 14}px) scale(${0.7 + 0.3 * p})`, opacity: Math.min(1, p * 1.5) }}>{k}</div>
          );
        })}
      </div>
      <div style={{ height: 130 }}>{f > hit + 4 && <Words text="One key. Everything stops." size={96} start={hit + 6} />}</div>
      <AbsoluteFill style={{ background: '#fff', opacity: flash * 0.35, pointerEvents: 'none' }} />
    </AbsoluteFill>
  );
};

// ---------- S7: end card
const EndScene = () => {
  const f = useCurrentFrame();
  const word = sp(f, 14), sub = sp(f, 30);
  return (
    <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center', flexDirection: 'column', gap: 34 }}>
      <div style={{ font: `600 156px/1 ${SANS}`, letterSpacing: '-0.045em', color: C.text, opacity: word, transform: `translateY(${(1 - word) * 30}px)`, filter: `blur(${(1 - word) * 10}px)` }}>openuse</div>
      <div style={{ font: `500 30px ${MONO}`, letterSpacing: '.02em', color: C.mute, opacity: sub, transform: `translateY(${(1 - sub) * 12}px)` }}>openuse.sh</div>
    </AbsoluteFill>
  );
};


// ======================================================================
// Agent UI replicas (ChatGPT, Claude, Devin, Capy, Codex)
// ======================================================================
const APPLE = '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", sans-serif';
const PROMPT = 'Book Bellwether for 2 on Friday at 7pm, then text Sam';
const typedOf = (f, a = 2, b = 16) => PROMPT.slice(0, Math.floor(lerp(f, a, b, 0, PROMPT.length, Easing.linear)));
const OUMark = ({ size = 18 }) => (
  <div style={{ width: size * 1.7, height: size, borderRadius: size, background: C.acc, position: 'relative', flex: 'none' }}>
    <div style={{ position: 'absolute', right: size * 0.12, top: size * 0.12, width: size * 0.76, height: size * 0.76, borderRadius: '50%', background: '#fff' }} />
  </div>
);
const Spin = ({ f, color = '#999', size = 14 }) => (
  <div style={{ width: size, height: size, borderRadius: '50%', border: `2px solid ${color}33`, borderTopColor: color, transform: `rotate(${f * 24}deg)` }} />
);
// connector result row shared by all replicas, styled per app via props
const UseRow = ({ f, at, dark, font = APPLE, accent = C.acc }) => {
  const p = sp(f, at), done = f > at + 14;
  return (
    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 12, padding: '12px 16px', borderRadius: 14, background: dark ? '#232323' : '#fff', boxShadow: `inset 0 0 0 1px ${dark ? '#333' : '#e6e6e6'}`, font: `500 19px ${font}`, color: dark ? '#eee' : '#111', opacity: p, transform: `translateY(${(1 - p) * 10}px)` }}>
      <OUMark size={18} />
      <span>openuse</span>
      <span style={{ color: dark ? '#888' : '#8a8a8a', fontWeight: 400 }}>{done ? 'Connected to Alex’s MacBook Pro' : 'Connecting to Alex’s MacBook Pro…'}</span>
      {done ? <span style={{ width: 9, height: 9, borderRadius: 5, background: accent, boxShadow: `0 0 10px ${accent}` }} /> : <Spin f={f} />}
    </div>
  );
};
const AppWin = ({ children, bg = '#fff', dark, title }) => (
  <div style={{ width: 1500, height: 880, borderRadius: 14, overflow: 'hidden', background: bg, position: 'relative', boxShadow: `0 0 0 1px ${dark ? 'rgba(255,255,255,.12)' : 'rgba(0,0,0,.18)'}, 0 60px 140px -30px rgba(0,0,0,.85)` }}>
    <div style={{ position: 'absolute', left: 18, top: 18, display: 'flex', gap: 8, zIndex: 5 }}>{['#ff5f57', '#febc2e', '#28c840'].map((c) => <i key={c} style={{ width: 12, height: 12, borderRadius: 6, background: c, display: 'block' }} />)}</div>
    {title}
    {children}
  </div>
);

const ChatGPTUI = ({ f, refuse }) => {
  const sent = refuse ? true : f > 18, t = typedOf(f);
  const side = ['New chat', 'Search chats', 'Images', 'Codex', 'GPTs'];
  return (
    <AppWin bg="#fff">
      <div style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: 260, background: '#f9f9f9', borderRight: '1px solid #ececec', padding: '60px 10px', font: `400 15px ${APPLE}`, color: '#0d0d0d' }}>
        <div style={{ padding: '0 10px 18px' }}><Logo name="openai" size={26} color="#0d0d0d" /></div>
        {side.map((x) => <div key={x} style={{ padding: '9px 10px', borderRadius: 10 }}>{x}</div>)}
        <div style={{ padding: '22px 10px 8px', color: '#8f8f8f', fontSize: 13 }}>Chats</div>
        {['Weekend plans', 'Q3 offsite agenda', 'Trip to Lisbon'].map((x) => <div key={x} style={{ padding: '8px 10px', color: '#0d0d0d' }}>{x}</div>)}
      </div>
      <div style={{ position: 'absolute', left: 290, top: 18, font: `500 19px ${APPLE}`, color: '#0d0d0d' }}>ChatGPT <span style={{ color: '#8f8f8f' }}>⌄</span></div>
      <div style={{ position: 'absolute', left: 260, right: 0, top: 0, bottom: 0 }}>
        {!sent ? (
          <div style={{ position: 'absolute', left: 0, right: 0, top: 300, textAlign: 'center' }}>
            <div style={{ font: `400 34px ${APPLE}`, color: '#0d0d0d', marginBottom: 34 }}>Where should we begin?</div>
          </div>
        ) : (
          <div style={{ position: 'absolute', left: 170, right: refuse ? 450 : 170, top: 110 }}>
            <div style={{ marginLeft: 'auto', width: 'fit-content', maxWidth: refuse ? 420 : 560, padding: '12px 18px', borderRadius: 22, background: '#f4f4f4', font: `400 19px/1.45 ${APPLE}`, color: '#0d0d0d' }}>{PROMPT}</div>
            <div style={{ marginTop: 34, font: `400 19px/1.6 ${APPLE}`, color: '#0d0d0d', opacity: refuse ? 1 : sp(f, 20) }}>{refuse ? <Say t={refuse} /> : 'On it. I’ll do this on your Mac.'}</div>
            {!refuse && <div style={{ marginTop: 16 }}><UseRow f={f} at={22} /></div>}
          </div>
        )}
        <div style={{ position: 'absolute', left: '50%', transform: 'translateX(-50%)', top: sent ? 740 : 400, width: 760, height: 60, borderRadius: 30, background: '#fff', boxShadow: '0 0 0 1px #e5e5e5, 0 8px 24px rgba(0,0,0,.06)', display: 'flex', alignItems: 'center', padding: '0 12px 0 20px', gap: 14, font: `400 18px ${APPLE}` }}>
          <span style={{ fontSize: 26, color: '#5d5d5d' }}>+</span>
          <span style={{ flex: 1, color: sent || !t ? '#8f8f8f' : '#0d0d0d', whiteSpace: 'nowrap', overflow: 'hidden' }}>{sent ? 'Ask anything' : t || 'Ask anything'}</span>
          <div style={{ width: 38, height: 38, borderRadius: 19, background: '#0d0d0d', display: 'grid', placeItems: 'center', color: '#fff', fontSize: 18 }}>↑</div>
        </div>
      </div>
    </AppWin>
  );
};

const ClaudeUI = ({ f, refuse }) => {
  const sent = f > 18, t = typedOf(f);
  const SERIF = 'Georgia, "Times New Roman", serif';
  return (
    <AppWin bg="#faf9f5">
      <div style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: 72, borderRight: '1px solid #e8e6dc', background: '#f5f4ed', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 22, paddingTop: 60 }}>
        {[0, 1, 2, 3].map((i) => <div key={i} style={{ width: 22, height: 22, borderRadius: 6, boxShadow: 'inset 0 0 0 1.6px #73726c' }} />)}
      </div>
      {!sent ? (
        <div style={{ position: 'absolute', left: 72, right: 0, top: 250, textAlign: 'center' }}>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 16, font: `400 46px ${SERIF}`, color: '#3d3929' }}><Logo name="claude" size={42} color="#D97757" />Evening, Alex</div>
        </div>
      ) : (
        <div style={{ position: 'absolute', left: 330, right: 330, top: 90 }}>
          <div style={{ width: 'fit-content', maxWidth: 620, padding: '12px 18px', borderRadius: 14, background: '#f0eee6', font: `400 19px/1.45 ${APPLE}`, color: '#141413' }}>{PROMPT}</div>
          <div style={{ marginTop: 30, display: 'flex', gap: 14, opacity: refuse ? 1 : sp(f, 20) }}>
            <Logo name="claude" size={26} color="#D97757" />
            <div style={{ font: `400 21px/1.6 ${SERIF}`, color: '#141413' }}>{refuse ? <Say t={refuse} /> : 'I’ll book it in your browser, then message Sam.'}</div>
          </div>
          {!refuse && <div style={{ marginTop: 18, marginLeft: 40 }}><UseRow f={f} at={22} accent="#c96442" /></div>}
        </div>
      )}
      <div style={{ position: 'absolute', left: '50%', marginLeft: 36, transform: 'translateX(-50%)', top: sent ? 690 : 360, width: 720, height: 128, borderRadius: 20, background: '#fff', boxShadow: '0 0 0 1px #e3e1d7, 0 6px 20px rgba(60,50,20,.06)', padding: '20px 22px', font: `400 18px ${APPLE}` }}>
        <div style={{ color: sent || !t ? '#9a988f' : '#141413', whiteSpace: 'nowrap', overflow: 'hidden' }}>{sent ? 'Reply to Claude…' : t || 'How can I help you today?'}</div>
        <div style={{ position: 'absolute', left: 22, bottom: 16, display: 'flex', gap: 10 }}>{['+', '⚙'].map((x) => <div key={x} style={{ width: 32, height: 32, borderRadius: 8, boxShadow: 'inset 0 0 0 1px #e3e1d7', display: 'grid', placeItems: 'center', color: '#73726c' }}>{x}</div>)}</div>
        <div style={{ position: 'absolute', right: 18, bottom: 16, display: 'flex', alignItems: 'center', gap: 14, color: '#73726c', fontSize: 15 }}>Claude Opus 5.5 ⌄<div style={{ width: 34, height: 34, borderRadius: 9, background: '#c96442', display: 'grid', placeItems: 'center', color: '#fff' }}>↑</div></div>
      </div>
    </AppWin>
  );
};

const DevinUI = ({ f, refuse }) => {
  const sent = refuse ? true : f > 18, t = typedOf(f);
  const I = '"Inter", ' + APPLE;
  return (
    <AppWin bg="#fafafa">
      <div style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: 64, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 24, paddingTop: 70 }}>
        {[0, 1, 2, 3].map((i) => <div key={i} style={{ width: 22, height: 22, borderRadius: i === 1 ? 7 : 11, background: i === 1 ? '#111' : 'none', boxShadow: i === 1 ? 'none' : 'inset 0 0 0 1.6px #777' }} />)}
      </div>
      <div style={{ position: 'absolute', left: 64, top: 50, bottom: 14, width: 330, background: '#fff', borderRadius: 12, boxShadow: '0 0 0 1px #ececec', padding: '18px 16px', font: `400 16px ${I}`, color: '#111' }}>
        <div style={{ fontWeight: 500, marginBottom: 12 }}>Bots</div>
        {[['Big Boss', 'Everything you asked for, the Dropd…'], ['Security Reviewer', 'Added to the PR. Admins can requir…'], ['Design Engineer', 'The Dropdown bug is fixed: Add Su…']].map(([a, b], i) => (
          <div key={a} style={{ display: 'flex', gap: 12, padding: '9px 8px', borderRadius: 10, background: i === 1 ? '#f3f3f3' : 'none' }}><div style={{ width: 30, height: 30, borderRadius: 8, background: ['#dfe3ea', '#d9ddff', '#ffd9cf'][i] }} /><div><div style={{ fontSize: 15 }}>{a}</div><div style={{ fontSize: 13, color: '#888' }}>{b}</div></div></div>
        ))}
        <div style={{ fontWeight: 500, margin: '22px 0 10px' }}>Sessions</div>
        {['Book dinner + text Sam', 'Patch vulnerable dependencies', 'Review authentication changes'].map((x, i) => <div key={x} style={{ padding: '8px 10px', borderRadius: 8, background: i === 0 ? '#f3f3f3' : 'none', fontSize: 15 }}>· {x}</div>)}
      </div>
      <div style={{ position: 'absolute', left: 420, top: 62, font: `400 15px ${I}`, color: '#555' }}>Personal  ›  Book dinner + text Sam</div>
      <div style={{ position: 'absolute', left: 440, right: 60, top: 120 }}>
        {sent && <>
          <div style={{ marginLeft: 'auto', width: 'fit-content', maxWidth: 560, padding: '10px 16px', borderRadius: 14, background: '#efefef', font: `400 18px/1.45 ${I}`, color: '#111' }}>{PROMPT}</div>
          <div style={{ marginTop: 26, display: 'flex', gap: 14, opacity: refuse ? 1 : sp(f, 20) }}>
            <div style={{ width: 34, height: 34, borderRadius: 9, background: '#111', display: 'grid', placeItems: 'center' }}><SvgHtml html={DEVIN_MARK} size={20} color="#fff" /></div>
            <div><div style={{ font: `500 16px ${I}`, color: '#111' }}>Devin <span style={{ color: '#999', fontWeight: 400 }}>8:05 PM</span></div>
              <div style={{ font: `400 18px/1.55 ${I}`, color: '#111', marginTop: 4 }}>{refuse ? <Say t={refuse} /> : 'Starting on Alex’s MacBook Pro. I’ll book it in the browser, then use Messages.'}</div>
              {!refuse && <div style={{ marginTop: 14 }}><UseRow f={f} at={22} font={I} /></div>}</div>
          </div>
        </>}
      </div>
      <div style={{ position: 'absolute', left: 520, right: 140, bottom: 40, height: 120, borderRadius: 18, background: '#fff', boxShadow: '0 0 0 1px #e5e5e5', padding: '18px 20px', font: `400 17px ${I}` }}>
        <div style={{ color: sent || !t ? '#999' : '#111' }}>{sent ? 'Plan a feature, fix bugs, or perform a security scan' : t || 'Plan a feature, fix bugs, or perform a security scan'}</div>
        <div style={{ position: 'absolute', right: 16, bottom: 14, display: 'flex', alignItems: 'center', gap: 14, color: '#777' }}>Ultra<div style={{ width: 34, height: 34, borderRadius: 17, background: '#111', color: '#fff', display: 'grid', placeItems: 'center' }}>↑</div></div>
      </div>
    </AppWin>
  );
};

const CapyUI = ({ f, refuse }) => {
  const sent = refuse ? true : f > 18, t = typedOf(f);
  return (
    <AppWin bg="#f7f7f7">
      <div style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: 250, padding: '56px 14px', font: `400 15px ${APPLE}`, color: '#222' }}>
        <div style={{ height: 30, marginBottom: 18, color: '#000' }}><div style={{ width: 92, height: 26, lineHeight: 0 }} dangerouslySetInnerHTML={{ __html: CAPY_WORD.replace('<svg', '<svg width="92" height="26"').replace(/fill="white"/g, 'fill="__W"').replace(/fill="black"/g, 'fill="white"').replace(/fill="__W"/g, 'fill="black"') }} /></div>
        {['New thread', 'Threads', 'Issues', 'Pull requests', 'Automations'].map((x) => <div key={x} style={{ padding: '7px 8px' }}>{x}</div>)}
        <div style={{ color: '#999', fontSize: 13, margin: '18px 8px 6px' }}>Captains</div>
        {[['Personal', 1], ['Web', 2], ['API', 1]].map(([x, n], i) => <div key={x} style={{ display: 'flex', padding: '7px 8px', borderRadius: 8, background: i === 0 ? '#ebebeb' : 'none' }}>{x}<span style={{ marginLeft: 'auto', minWidth: 20, height: 20, borderRadius: 10, background: '#3a5bd9', color: '#fff', fontSize: 12, display: 'grid', placeItems: 'center' }}>{n}</span></div>)}
      </div>
      <div style={{ position: 'absolute', left: 250, top: 12, bottom: 12, width: 720, background: '#fff', borderRadius: 14, boxShadow: '0 0 0 1px #e8e8e8' }}>
        <div style={{ position: 'absolute', left: 40, right: 40, top: 50 }}>
          {sent && <>
            <div style={{ marginLeft: 'auto', width: 'fit-content', maxWidth: 480, padding: '14px 18px', borderRadius: 14, background: '#f0f0f0', font: `400 19px/1.5 ${APPLE}`, color: '#111' }}>{PROMPT}</div>
            <div style={{ textAlign: 'center', margin: '24px 0', color: '#888', font: `400 16px ${APPLE}`, opacity: refuse ? 1 : sp(f, 19) }}>Worked for 2s</div>
            <div style={{ font: `400 19px/1.6 ${APPLE}`, color: '#111', opacity: refuse ? 1 : sp(f, 20) }}>{refuse ? <Say t={refuse} /> : <>Booking <span style={{ color: '#3a5bd9' }}>Bellwether</span> on Alex’s MacBook Pro, then texting <span style={{ color: '#3a5bd9' }}>Sam</span>.</>}</div>
            {!refuse && <div style={{ marginTop: 16 }}><UseRow f={f} at={22} accent="#3a5bd9" /></div>}
          </>}
        </div>
        <div style={{ position: 'absolute', left: 30, right: 30, bottom: 60, height: 116, borderRadius: 14, background: '#fff', boxShadow: '0 0 0 1px #e2e2e2, 0 4px 14px rgba(0,0,0,.05)', padding: '18px 20px', font: `400 18px ${APPLE}` }}>
          <div style={{ color: sent || !t ? '#999' : '#111', whiteSpace: 'nowrap', overflow: 'hidden' }}>{sent ? 'Reply…' : t || 'Ask Capy anything'}</div>
          <div style={{ position: 'absolute', left: 20, bottom: 14, display: 'flex', gap: 22, alignItems: 'center', color: '#555', fontSize: 16 }}>+<span><Logo name="claude" size={15} color="#555" /> Claude Opus 5.5 ⌄</span><span>Medium ⌄</span></div>
          <div style={{ position: 'absolute', right: 14, bottom: 12, width: 38, height: 38, borderRadius: 9, background: '#3a5bd9', color: '#fff', display: 'grid', placeItems: 'center' }}>↑</div>
        </div>
        <div style={{ position: 'absolute', left: 40, bottom: 22, font: `400 15px ${APPLE}`, color: '#555' }}>☁ Cloud <span style={{ color: '#2fa84f' }}>●</span></div>
      </div>
      <div style={{ position: 'absolute', left: 990, right: 20, top: 56, display: refuse ? 'none' : 'block', font: `400 16px ${APPLE}`, color: '#222' }}>
        {[['Needs you', 1, ['Confirm table for Friday']], ['In progress', 2, ['Book Bellwether · 7pm', 'Text Sam the details']]].map(([h, n, items]) => (
          <div key={h} style={{ marginBottom: 18 }}><div style={{ padding: '8px 12px', borderRadius: 8, background: '#ededed', fontWeight: 500 }}>{h} <span style={{ color: '#999' }}>{n}</span></div>
            {items.map((x) => <div key={x} style={{ padding: '10px 12px' }}>◔ {x}<div style={{ color: '#999', fontSize: 14 }}>on Alex’s MacBook Pro</div></div>)}</div>
        ))}
      </div>
    </AppWin>
  );
};

const CodexUI = ({ f, refuse }) => {
  const sent = refuse ? true : f > 18, t = typedOf(f);
  return (
    <AppWin bg="#181818" dark>
      <div style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: 260, background: '#1f1f1f', borderRight: '1px solid #2b2b2b', padding: '60px 14px', font: `400 15px ${APPLE}`, color: '#cfcfcf' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 20, color: '#fff', fontWeight: 500 }}><Logo name="openai" size={20} color="#fff" />Codex</div>
        {['New thread', 'Automations', 'Skills'].map((x) => <div key={x} style={{ padding: '8px 8px' }}>{x}</div>)}
        <div style={{ color: '#777', fontSize: 13, margin: '18px 8px 6px' }}>Threads</div>
        {['Book dinner + text Sam', 'Fix flaky checkout test', 'Refactor auth middleware'].map((x, i) => <div key={x} style={{ padding: '8px 8px', borderRadius: 8, background: i === 0 ? '#2a2a2a' : 'none' }}>{x}</div>)}
      </div>
      <div style={{ position: 'absolute', left: 260, right: 0, top: 0, bottom: 0 }}>
        {!sent ? <div style={{ position: 'absolute', left: 0, right: 0, top: 300, textAlign: 'center', font: `400 34px ${APPLE}`, color: '#f2f2f2' }}>What should we build?</div> : (
          <div style={{ position: 'absolute', left: 160, right: 160, top: 110 }}>
            <div style={{ marginLeft: 'auto', width: 'fit-content', maxWidth: 560, padding: '12px 18px', borderRadius: 18, background: '#2a2a2a', font: `400 19px/1.45 ${APPLE}`, color: '#f2f2f2' }}>{PROMPT}</div>
            <div style={{ marginTop: 30, font: `400 19px/1.6 ${APPLE}`, color: '#e6e6e6', opacity: refuse ? 1 : sp(f, 20) }}>{refuse ? <Say t={refuse} /> : 'Using your Mac for this one.'}</div>
            {!refuse && <div style={{ marginTop: 16 }}><UseRow f={f} at={22} dark /></div>}
          </div>
        )}
        <div style={{ position: 'absolute', left: '50%', transform: 'translateX(-50%)', top: sent ? 720 : 380, width: 780, height: 110, borderRadius: 22, background: '#262626', boxShadow: 'inset 0 0 0 1px #343434', padding: '18px 22px', font: `400 18px ${APPLE}` }}>
          <div style={{ color: sent || !t ? '#8a8a8a' : '#f2f2f2', whiteSpace: 'nowrap', overflow: 'hidden' }}>{sent ? 'Ask for follow-up changes' : t || 'Ask Codex anything'}</div>
          <div style={{ position: 'absolute', left: 22, bottom: 14, display: 'flex', gap: 18, color: '#9a9a9a', fontSize: 15 }}><span>+</span><span>GPT-5.5 ⌄</span><span>Local ⌄</span></div>
          <div style={{ position: 'absolute', right: 14, bottom: 12, width: 36, height: 36, borderRadius: 18, background: '#f2f2f2', color: '#111', display: 'grid', placeItems: 'center' }}>↑</div>
        </div>
      </div>
    </AppWin>
  );
};

// ======================================================================
// Opening: a word-locked montage. Like a face-aligned supercut, every cut puts
// the word "Sorry" at the exact same spot and size in the frame (dead centre),
// while everything around it (app, theme, layout, sentence) changes. No camera
// moves at all: static frames, hard cuts, accelerating rhythm.
// ======================================================================
const StreamCtx = React.createContext({ f: 1e9, at: 0, rate: 1 });
// agent reply streamed word by word, like real chat output (layout stays fixed)
const Say = ({ t }) => {
  const { f, at, rate } = React.useContext(StreamCtx);
  const words = t.split(' ');
  return (
    <span data-say="1">
      {words.map((w, i) => {
        const o = Math.max(0, Math.min(1, (f - (at + i / rate)) / 3));
        const inner = i === 0 && w.startsWith('Sorry') ? <><span data-lock="1">Sorry</span>{w.slice(5)}</> : w;
        return <React.Fragment key={i}><span data-w="1" style={{ opacity: o }}>{inner}</span>{i < words.length - 1 ? ' ' : ''}</React.Fragment>;
      })}
    </span>
  );
};

const SamAvatar = ({ size, r }) => <div style={{ width: size, height: size, borderRadius: r, background: 'linear-gradient(140deg,#8fd0c0,#3f8f86)', color: '#fff', display: 'grid', placeItems: 'center', font: `700 ${size * 0.52}px ${APPLE}`, flex: 'none' }}>S</div>;
const GrokBotUI = ({ refuse, extra }) => {
  const L = '"Lato", ' + APPLE;
  return (
    <AppWin bg="#fff">
      <div style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: 330, background: '#3f0e40', padding: '64px 0 0', font: `400 17px ${L}`, color: 'rgba(255,255,255,.72)' }}>
        <div style={{ padding: '0 22px 16px', font: `800 20px ${L}`, color: '#fff' }}>Alex’s Team ⌄</div>
        {['Threads', 'Activity', 'Drafts & sent'].map((x) => <div key={x} style={{ padding: '6px 22px' }}>{x}</div>)}
        <div style={{ padding: '18px 22px 6px', fontSize: 15 }}>Channels</div>
        {['general', 'dinner-plans', 'launch'].map((x) => <div key={x} style={{ padding: '6px 22px' }}># {x}</div>)}
        <div style={{ padding: '18px 22px 6px', fontSize: 15 }}>Direct messages</div>
        <div style={{ margin: '0 10px', padding: '6px 12px', borderRadius: 7, background: '#1164a3', color: '#fff', display: 'flex', alignItems: 'center', gap: 10 }}><Img src={staticFile('agents/grokbot.png')} style={{ width: 22, height: 22, borderRadius: 5 }} />Grok Bot</div>
        <div style={{ padding: '6px 22px', display: 'flex', alignItems: 'center', gap: 10 }}><SamAvatar size={22} r={5} />Sam</div>
      </div>
      <div style={{ position: 'absolute', left: 330, right: 0, top: 0, height: 74, borderBottom: '1px solid #e2e2e2', display: 'flex', alignItems: 'center', gap: 12, padding: '14px 30px 0', font: `800 21px ${L}`, color: '#1d1c1d' }}>
        <Img src={staticFile('agents/grokbot.png')} style={{ width: 28, height: 28, borderRadius: 6 }} />Grok Bot <span style={{ font: `700 12px ${L}`, color: '#616061', background: '#e8e8e8', padding: '2px 5px', borderRadius: 3 }}>APP</span>
      </div>
      <div style={{ position: 'absolute', left: 330, right: 0, top: 74, padding: '34px 40px', font: `400 20px/1.5 ${L}`, color: '#1d1c1d', display: 'flex', flexDirection: 'column', gap: 28 }}>
        <div style={{ display: 'flex', gap: 16 }}><Img src={staticFile('alex.jpg')} style={{ width: 46, height: 46, borderRadius: 9, objectFit: 'cover', display: 'block', flex: 'none' }} />
          <div><div><b>Alex</b> <span style={{ color: '#616061', fontSize: 15 }}>8:04 PM</span></div><div data-prompt="1">{PROMPT}</div></div></div>
        <div style={{ display: 'flex', gap: 16 }}><Img src={staticFile('agents/grokbot.png')} style={{ width: 46, height: 46, borderRadius: 9, flex: 'none' }} />
          <div><div><b>Grok Bot</b> <span style={{ font: `700 12px ${L}`, color: '#616061', background: '#e8e8e8', padding: '2px 5px', borderRadius: 3 }}>APP</span> <span style={{ color: '#616061', fontSize: 15 }}>8:04 PM</span></div><div style={{ maxWidth: 820 }}><Say t={refuse} /></div></div></div>
        {extra && extra.o > 0.001 && (
          <div data-extra="1" style={{ display: 'flex', gap: 16, opacity: Math.min(1, extra.o), transform: `translateY(${(1 - Math.min(1, extra.o)) * 12}px)` }}><Img src={staticFile('agents/grokbot.png')} style={{ width: 46, height: 46, borderRadius: 9, flex: 'none' }} />
            <div><div><b>Grok Bot</b> <span style={{ font: `700 12px ${L}`, color: '#616061', background: '#e8e8e8', padding: '2px 5px', borderRadius: 3 }}>APP</span> <span style={{ color: '#616061', fontSize: 15 }}>8:05 PM</span></div><div style={{ maxWidth: 820 }}>{extra.body}</div></div></div>
        )}
      </div>
      {extra && extra.typing > 0.01 && <div style={{ position: 'absolute', left: 362, bottom: 4, font: `400 14px ${L}`, color: '#616061', opacity: extra.typing }}><b>Grok Bot</b> is typing…</div>}
      <div style={{ position: 'absolute', left: 360, right: 30, bottom: 26, height: 96, borderRadius: 10, boxShadow: 'inset 0 0 0 1px #bbbabb', padding: '16px 18px', font: `400 18px ${L}`, color: '#8a8a8a' }}>Message Grok Bot</div>
    </AppWin>
  );
};

const PhoneUI = ({ refuse }) => (
  <div style={{ width: 1500, height: 880, position: 'relative', background: '#0b0b0d' }}>
    <div style={{ position: 'absolute', left: 540, top: 20, width: 420, height: 840, borderRadius: 54, background: '#000', boxShadow: '0 0 0 2px #2a2a2e, 0 0 0 9px #111' }}>
      <div style={{ position: 'absolute', left: 0, right: 0, top: 0, height: 120, background: 'rgba(28,28,30,.96)', borderRadius: '54px 54px 0 0', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'flex-end', paddingBottom: 10, gap: 4, font: `500 13px ${APPLE}`, color: '#fff' }}>
        <Img src={staticFile('agents/manus.png')} style={{ width: 44, height: 44, borderRadius: 22 }} />Manus
      </div>
      <div style={{ position: 'absolute', left: 16, right: 16, top: 150, display: 'flex', flexDirection: 'column', gap: 10, font: `400 17px/1.32 ${APPLE}` }}>
        <div style={{ alignSelf: 'flex-end', maxWidth: 280, padding: '8px 14px', borderRadius: 20, background: '#0a84ff', color: '#fff' }}>Can you book Bellwether for Friday and text Sam?</div>
        <div style={{ alignSelf: 'flex-start', maxWidth: 290, padding: '8px 14px', borderRadius: 20, background: '#26252a', color: '#fff' }}><Say t={refuse} /></div>
      </div>
    </div>
  </div>
);

const TerminalUI = ({ refuse }) => {
  const M = MONO + ', Menlo, monospace';
  return (
    <AppWin bg="#0f1115" dark title={<div style={{ position: 'absolute', left: 0, right: 0, top: 14, textAlign: 'center', font: `500 14px ${APPLE}`, color: '#8b8f98' }}>alex — agent — 120×40</div>}>
      <div style={{ position: 'absolute', left: 40, right: 40, top: 70, font: `400 19px/1.7 ${M}`, color: '#d7dae0' }}>
        <div style={{ color: '#6b7280' }}>~/projects/weekend</div>
        <div><span style={{ color: '#7aa2f7' }}>❯</span> book bellwether for 2 on friday at 7pm, then text sam</div>
        <div style={{ height: 18 }} />
        <div style={{ display: 'flex', gap: 12 }}><span style={{ color: '#e0af68' }}>●</span><span><Say t={refuse} /></span></div>
        <div style={{ height: 18 }} />
        <div><span style={{ color: '#7aa2f7' }}>❯</span> <span style={{ display: 'inline-block', width: 11, height: 22, background: '#d7dae0', verticalAlign: 'middle' }} /></div>
      </div>
    </AppWin>
  );
};

// the last beat: the word alone on black, same anchor, in the title typeface.
// data-full holds the line it turns into, so we can measure it once.
const ALONE_FONT = `600 20px/1 ${SANS}`;
const UNBLOCK = 'Unblock your agent.';
const AloneUI = ({ refuse }) => (
  <div style={{ width: 1500, height: 880, position: 'relative' }}>
    <div style={{ position: 'absolute', left: 600, top: 420, font: ALONE_FONT, letterSpacing: '-0.045em', color: '#f4f6fb', whiteSpace: 'nowrap' }}><Say t={refuse} /></div>
    <span data-full="1" style={{ position: 'absolute', left: 600, top: 420, font: ALONE_FONT, letterSpacing: '-0.045em', whiteSpace: 'nowrap', visibility: 'hidden' }}>{UNBLOCK}</span>
  </div>
);

const ONIT = 'On it. Booking Bellwether for Friday at 7pm and texting Sam.';
// [UI, reply, shot length in frames, words per frame, frame the reply starts]
const SHOTS = [
  [GrokBotUI, 'Sorry, I can’t see your computer, so I can’t book that or text Sam for you.', 92, 0.3, 14],
  [ChatGPTUI, 'Sorry, I don’t have access to your computer.', 46, 0.45, 6],
  [DevinUI, 'Sorry, I can’t see your screen.', 22, 0.8, -3],
  [CodexUI, 'Sorry, I can’t do that on your computer.', 20, 1, -3],
  [CapyUI, 'Sorry, I don’t have access to that.', 11, 9, -3],
  [PhoneUI, 'Sorry, I can’t see your screen.', 7, 9, -3],
  [TerminalUI, 'Sorry, I don’t have access to your computer.', 6, 9, -3],
  [GrokBotUI, 'Sorry, I can’t do that on your computer.', 4, 9, -3],
  [ChatGPTUI, 'Sorry, I can’t see your computer.', 4, 9, -3],
  [DevinUI, 'Sorry, I don’t have access to that.', 3, 9, -3],
  [CodexUI, 'Sorry, I can’t see your screen.', 3, 9, -3],
  [CapyUI, 'Sorry, I can’t see your computer.', 3, 9, -3],
  [TerminalUI, 'Sorry, I can’t do that on your computer.', 3, 9, -3],
  [PhoneUI, 'Sorry, I don’t have access to your computer.', 3, 9, -3],
];
const MEASURE = [...SHOTS.map((s) => [s[0], s[1]]), [AloneUI, 'Sorry,']];
const SHOT_AT = SHOTS.reduce((a, s) => [...a, a[a.length - 1] + s[2]], [0]);
const BEATS_LEN = SHOT_AT[SHOTS.length];
// "Sorry," alone -> backspaced -> "Unblock your agent." typed at the same spot -> grows to centre
const AL = { caret: 4, del: 16, del1: 28, type: 36, type1: 60, grow: 72, grow1: 92, out: 102, len: 112 };
const ALONE_AT = BEATS_LEN;
const OPEN_LEN = ALONE_AT + AL.len;
const W = 1500, H = 880;
const SORRY_W = 118; // on-screen width of "Sorry" in every shot (the "face size")
const AX = 960, AY = 540; // where the centre of "Sorry" sits in every shot
const CARD_S = 0.6, CARD_X = 960 - (W / 2) * CARD_S, CARD_Y = 540 - (H / 2) * CARD_S; // the card the story picks up
const lockXf = ([lx, ly, lw, lh]) => { const S = SORRY_W / lw; return [AX - (lx + lw / 2) * S, AY - (ly + lh / 2) * S, S]; };

const Caret = ({ on }) => <span style={{ display: 'inline-block', width: '0.07em', height: '0.92em', marginLeft: '0.05em', verticalAlign: '-0.12em', background: '#f4f6fb', opacity: on ? 1 : 0 }} />;

const AloneBeat = ({ a, m }) => {
  const [lx, ly, lw, lh, uw] = m;
  const [tx0, ty0, S0] = lockXf(m);
  const S1 = 1250 / uw, tx1 = 960 - (lx + uw / 2) * S1, ty1 = 540 - (ly + lh / 2) * S1;
  const g = lerp(a, AL.grow, AL.grow1, 0, 1, IO);
  // move the text's left-middle point in a straight line while the scale changes geometrically
  const px = lx, py = ly + lh / 2;
  const sx = (tx0 + px * S0) + ((tx1 + px * S1) - (tx0 + px * S0)) * g, sy = (ty0 + py * S0) + ((ty1 + py * S1) - (ty0 + py * S0)) * g;
  const S = S0 * Math.pow(S1 / S0, g), tx = sx - px * S, ty = sy - py * S;
  let text = 'Sorry,';
  if (a >= AL.del) text = text.slice(0, Math.max(0, 6 - (Math.floor((a - AL.del) / 2) + 1)));
  if (a >= AL.type) text = UNBLOCK.slice(0, Math.min(UNBLOCK.length, Math.floor((a - AL.type) * (UNBLOCK.length / (AL.type1 - AL.type))) + 1));
  const busy = (a >= AL.del && a < AL.del1) || (a >= AL.type && a < AL.type1);
  const caretOn = a >= AL.caret && a < AL.grow + 6 && (busy || Math.floor(a / 8) % 2 === 0);
  const o = lerp(a, AL.out, AL.out + 10, 1, 0), oy = lerp(a, AL.out, AL.out + 12, 0, -40);
  return (
    <AbsoluteFill style={{ background: `rgba(0,0,0,${o})` }}>
      <div style={{ position: 'absolute', left: 0, top: 0, width: W, height: H, transformOrigin: '0 0', transform: `translate(${tx}px, ${ty + oy}px) scale(${S})`, opacity: o }}>
        <div style={{ position: 'absolute', left: 600, top: 420, font: ALONE_FONT, letterSpacing: '-0.045em', color: '#f4f6fb', whiteSpace: 'nowrap' }}>{text}<Caret on={caretOn} /></div>
      </div>
    </AbsoluteFill>
  );
};

const Opening = () => {
  const f = useCurrentFrame();
  const meas = React.useRef([]);
  const [M, setM] = React.useState(null);
  const [handle] = React.useState(() => delayRender('measure replies'));
  React.useLayoutEffect(() => {
    const run = () => {
      setM(meas.current.map((root) => {
        const rr = root.getBoundingClientRect(), k = rr.width / W;
        const r = root.querySelector('[data-lock]').getBoundingClientRect();
        const full = root.querySelector('[data-full]');
        return [(r.left - rr.left) / k, (r.top - rr.top) / k, r.width / k, r.height / k, full ? full.getBoundingClientRect().width / k : 0];
      }));
      continueRender(handle);
    };
    (document.fonts ? document.fonts.ready : Promise.resolve()).then(run);
  }, []);
  if (!M) {
    return (
      <AbsoluteFill style={{ visibility: 'hidden' }}>
        {MEASURE.map(([UI, t], i) => <div key={i} ref={(r) => { meas.current[i] = r; }} style={{ position: 'absolute', left: 0, top: 0, width: W, height: H }}><StreamCtx.Provider value={{ f: 1e9, at: 0, rate: 1 }}><UI f={100} refuse={t} /></StreamCtx.Provider></div>)}
      </AbsoluteFill>
    );
  }
  let shot = null;
  const i = SHOTS.findIndex((_, k) => f < SHOT_AT[k + 1]);
  if (i >= 0) {
    const [UI, t, , rate, at] = SHOTS[i];
    const [tx, ty, S] = lockXf(M[i]);
    shot = (
      <AbsoluteFill style={{ overflow: 'hidden', background: '#000' }}>
        <div style={{ position: 'absolute', left: 0, top: 0, width: W, height: H, transformOrigin: '0 0', transform: `translate(${tx}px, ${ty}px) scale(${S})` }}>
          <StreamCtx.Provider value={{ f: f - SHOT_AT[i], at, rate }}><UI f={100} refuse={t} /></StreamCtx.Provider>
        </div>
      </AbsoluteFill>
    );
  } else if (f < ALONE_AT + AL.len) {
    shot = <AloneBeat a={f - ALONE_AT} m={M[M.length - 1]} />;
  }
  return (
    <AbsoluteFill style={{ overflow: 'hidden' }}>
      {shot}
    </AbsoluteFill>
  );
};

// ======================================================================
// Swarm: the agent apps multiply into a wall of live mini windows
// ======================================================================
const ICONS = {
  codex: ['codex.svg', '#fff', 0.14], chatgpt: ['chatgpt.svg', '#fff', 0.16], claude: ['claude.png', '#d97757', 0], devin: ['devin.png', '#000', 0],
  cursor: ['cursor.svg', '#f4f4f0', 0], perplexity: ['perplexity.svg', '#000', 0], replit: ['replit.png', '#fff', 0.1], lovable: ['lovable.png', '#fff', 0],
  bolt: ['bolt.svg', '#000', 0], v0: ['v0.png', '#000', 0], manus: ['manus.png', '#fff', 0], grok: ['grok.png', '#000', 0], cline: ['cline.svg', '#fff', 0.14],
  kilo: ['kilo.png', '#000', 0], amp: ['amp.svg', '#0f1a14', 0], factory: ['factory.svg', '#000', 0], augment: ['augment.svg', '#fff', 0.12], kiro: ['kiro.svg', '#7c3aed', 0],
  jules: ['jules.svg', '#fff', 0.1], warp: ['warp.png', '#000', 0], zed: ['zed.png', '#fff', 0.14], openhands: ['openhands.svg', '#000', 0], opencode: ['opencode.png', '#000', 0],
  trae: ['trae.png', '#000', 0], deepseek: ['deepseek.png', '#fff', 0.1], genspark: ['genspark.png', '#000', 0], lindy: ['lindy.png', '#fdf6ec', 0], n8n: ['n8n.png', '#fff', 0],
};
const AgentIcon = ({ id, size = 20 }) => {
  const r = size * 0.24;
  if (id === 'capy') return <AgentMark id="capy" size={size} radius={r} />;
  if (id === 'grokbot') return <AgentMark id="grokbot" size={size} radius={r} />;
  if (id === 'gemini') return <div style={{ width: size, height: size, borderRadius: r, background: '#fff', display: 'grid', placeItems: 'center', flex: 'none' }}><Logo name="googlegemini" size={size * 0.66} color="#4285f4" /></div>;
  if (id === 'copilot') return <div style={{ width: size, height: size, borderRadius: r, background: '#000', display: 'grid', placeItems: 'center', flex: 'none' }}><Logo name="githubcopilot" size={size * 0.66} color="#fff" /></div>;
  if (id === 'windsurf') return <div style={{ width: size, height: size, borderRadius: r, background: '#0b100f', display: 'grid', placeItems: 'center', flex: 'none' }}><Logo name="windsurf" size={size * 0.66} color="#fff" /></div>;
  const [file, bg, pad] = ICONS[id];
  return <div style={{ width: size, height: size, borderRadius: r, background: bg, overflow: 'hidden', flex: 'none', padding: size * pad, boxSizing: 'border-box', boxShadow: 'inset 0 0 0 0.5px rgba(127,127,127,.35)' }}><Img src={staticFile('agents/' + file)} style={{ width: '100%', height: '100%', objectFit: 'contain', display: 'block' }} /></div>;
};

// [id, name, kind, theme] kind: web | term | ide | slack | phone
const SWARM = [
  ['codex', 'Codex', 'web', 'dark'], ['chatgpt', 'ChatGPT', 'phone', 'light'], ['claude', 'Claude Code', 'term', 'claude'], ['devin', 'Devin', 'slack', 'light'],
  ['capy', 'Capy', 'web', 'light'], ['cursor', 'Cursor', 'ide', 'dark'], ['gemini', 'Gemini', 'web', 'light'], ['copilot', 'GitHub Copilot', 'ide', 'vscode'],
  ['windsurf', 'Windsurf', 'ide', 'dark'], ['perplexity', 'Comet', 'web', 'dark'], ['replit', 'Replit', 'web', 'dark'], ['lovable', 'Lovable', 'web', 'light'],
  ['bolt', 'Bolt', 'web', 'dark'], ['v0', 'v0', 'web', 'dark'], ['manus', 'Manus', 'web', 'light'], ['grok', 'Grok', 'phone', 'dark'],
  ['cline', 'Cline', 'ide', 'vscode'], ['kilo', 'Kilo Code', 'ide', 'vscode'], ['amp', 'Amp', 'term', 'dark'], ['factory', 'Droid', 'term', 'dark'],
  ['augment', 'Augment', 'ide', 'vscode'], ['kiro', 'Kiro', 'ide', 'dark'], ['jules', 'Jules', 'web', 'light'], ['warp', 'Warp', 'term', 'dark'],
  ['zed', 'Zed', 'ide', 'light'], ['openhands', 'OpenHands', 'web', 'dark'], ['opencode', 'opencode', 'term', 'dark'], ['trae', 'Trae', 'ide', 'dark'],
  ['deepseek', 'DeepSeek', 'phone', 'light'], ['genspark', 'Genspark', 'web', 'light'], ['lindy', 'Lindy', 'slack', 'light'], ['n8n', 'n8n', 'web', 'dark'],
];
const TOOLS = ['screenshot()', 'click(1016, 222)', 'click(1016, 364)', 'type("Alex Kim")', 'click("Reserve")', 'open_app("Messages")', 'type("Booked…")', 'press("return")'];
const Bars = ({ n, color, w = [0.9, 0.7, 0.8, 0.55, 0.75, 0.6], h = 7, gap = 7 }) => (
  <div style={{ display: 'flex', flexDirection: 'column', gap }}>{Array.from({ length: n }).map((_, i) => <div key={i} style={{ height: h, width: `${w[i % w.length] * 100}%`, borderRadius: 4, background: color }} />)}</div>
);
const ConnPill = ({ dark, small }) => (
  <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: small ? '3px 8px' : '5px 10px', borderRadius: 99, background: dark ? 'rgba(61,92,255,.18)' : 'rgba(61,92,255,.1)', boxShadow: 'inset 0 0 0 1px rgba(61,92,255,.45)', font: `500 ${small ? 10 : 11}px ${APPLE}`, color: dark ? '#aab6ff' : '#2f49e0', whiteSpace: 'nowrap' }}>
    <OUMark size={small ? 8 : 9} />Connected to Alex’s Mac
  </div>
);
// one live mini app at 480x300; t = its own clock
const MiniApp = ({ a, t }) => {
  const [id, name, kind, theme] = a;
  const dark = theme !== 'light';
  const bg = { dark: '#141416', light: '#ffffff', claude: '#1a1915', vscode: '#1e1e1e' }[theme];
  const fg = dark ? '#ececec' : '#18181b', sub = dark ? 'rgba(255,255,255,.14)' : 'rgba(0,0,0,.09)', mute = dark ? '#8b8b90' : '#71717a';
  const typed = PROMPT.slice(0, Math.floor(Math.max(0, Math.min(1, t / 26)) * PROMPT.length));
  const steps = Math.max(0, Math.min(TOOLS.length, Math.floor((t - 30) / 9)));
  const conn = t > 28;
  const bar = (
    <div style={{ height: 34, display: 'flex', alignItems: 'center', gap: 6, padding: '0 10px', borderBottom: `1px solid ${sub}`, background: dark ? 'rgba(255,255,255,.03)' : '#f6f6f7', font: `600 14px ${APPLE}`, color: fg }}>
      {['#ff5f57', '#febc2e', '#28c840'].map((c) => <i key={c} style={{ width: 8, height: 8, borderRadius: 4, background: c, display: 'block' }} />)}
      <div style={{ marginLeft: 8, display: 'flex', alignItems: 'center', gap: 7 }}><AgentIcon id={id} size={22} />{name}</div>
    </div>
  );
  let body = null;
  if (kind === 'term') {
    const acc = theme === 'claude' ? '#d97757' : '#8196ff';
    body = (
      <div style={{ padding: '12px 14px', font: `400 11.5px/1.65 ${MONO}`, color: fg }}>
        <div style={{ color: acc }}>{'>'} <span style={{ color: fg }}>{typed}</span>{t < 28 && <span style={{ background: fg, opacity: t % 10 < 5 ? 1 : 0 }}>&nbsp;</span>}</div>
        {conn && <div style={{ color: mute, margin: '4px 0' }}>● open-use · <span style={{ color: '#4ade80' }}>connected</span> to Alex’s MacBook Pro</div>}
        {TOOLS.slice(0, steps).map((s, i) => <div key={i}><span style={{ color: acc }}>⏺</span> open_use.<span style={{ color: '#e5c07b' }}>{s}</span></div>)}
      </div>
    );
  } else if (kind === 'ide') {
    const side = theme === 'vscode' ? '#252526' : dark ? '#0f0f11' : '#f3f3f4';
    body = (
      <div style={{ position: 'absolute', inset: '34px 0 0 0', display: 'flex' }}>
        <div style={{ width: 70, background: side, padding: 10, borderRight: `1px solid ${sub}` }}><Bars n={9} color={sub} h={5} gap={8} /></div>
        <div style={{ flex: 1, padding: 12 }}>{[0.6, 0.85, 0.4, 0.7, 0.9, 0.5, 0.65, 0.8, 0.35, 0.6].map((w, i) => <div key={i} style={{ display: 'flex', gap: 5, marginBottom: 7 }}><div style={{ width: 10, height: 6, borderRadius: 3, background: sub }} /><div style={{ height: 6, width: `${w * 50}%`, borderRadius: 3, background: ['#c678dd', '#61afef', '#98c379', '#e5c07b'][i % 4], opacity: dark ? 0.7 : 0.55 }} /><div style={{ height: 6, width: `${(1 - w) * 30}%`, borderRadius: 3, background: sub }} /></div>)}</div>
        <div style={{ width: 190, background: side, borderLeft: `1px solid ${sub}`, padding: 10, font: `400 10.5px/1.45 ${APPLE}`, color: fg, display: 'flex', flexDirection: 'column', gap: 7 }}>
          <div style={{ padding: '6px 8px', borderRadius: 7, background: dark ? 'rgba(255,255,255,.07)' : '#fff', boxShadow: `inset 0 0 0 1px ${sub}` }}>{typed || ' '}</div>
          {conn && <ConnPill dark={dark} small />}
          {TOOLS.slice(0, Math.min(steps, 5)).map((s, i) => <div key={i} style={{ font: `400 9.5px ${MONO}`, color: mute }}>✓ open_use.{s}</div>)}
        </div>
      </div>
    );
  } else if (kind === 'slack') {
    body = (
      <div style={{ position: 'absolute', inset: '34px 0 0 0', display: 'flex' }}>
        <div style={{ width: 100, background: '#3f0e40', padding: '10px 8px', font: `500 10px ${APPLE}`, color: 'rgba(255,255,255,.75)', display: 'flex', flexDirection: 'column', gap: 6 }}>{['# general', '# dinner', '# eng', '# design'].map((c, i) => <div key={c} style={{ padding: '3px 5px', borderRadius: 4, background: i === 1 ? '#1164a3' : 'none', color: i === 1 ? '#fff' : undefined }}>{c}</div>)}</div>
        <div style={{ flex: 1, padding: 12, font: `400 11px/1.45 ${APPLE}`, color: '#1d1c1d', display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', gap: 8 }}><div style={{ width: 24, height: 24, borderRadius: 6, background: '#e8912d', flex: 'none' }} /><div><b>Alex</b><div><span style={{ color: '#1264a3', background: '#e8f5fa' }}>@{name}</span> {typed}</div></div></div>
          {conn && <div style={{ display: 'flex', gap: 8 }}><AgentIcon id={id} size={24} /><div><b>{name}</b> <span style={{ fontSize: 9, color: '#616061', background: '#eee', padding: '0 3px', borderRadius: 3 }}>APP</span><div style={{ marginTop: 3 }}><ConnPill small /></div>{steps > 2 && <div style={{ marginTop: 4, color: '#616061' }}>On it: booking now… ({steps}/8)</div>}</div></div>}
        </div>
      </div>
    );
  } else if (kind === 'phone') {
    return (
      <div style={{ width: 480, height: 300, borderRadius: 14, overflow: 'hidden', background: dark ? 'linear-gradient(160deg,#1b1d24,#0b0c10)' : 'linear-gradient(160deg,#e9ecf5,#cfd6e6)', position: 'relative' }}>
        <div style={{ position: 'absolute', left: 168, top: 14, width: 144, height: 300, borderRadius: 26, background: '#0a0a0a', padding: 5, boxShadow: '0 20px 40px rgba(0,0,0,.35)' }}>
          <div style={{ position: 'relative', width: '100%', height: '100%', borderRadius: 21, background: dark ? '#000' : '#fff', overflow: 'hidden', font: `400 8.5px/1.4 ${APPLE}`, color: fg }}>
            <div style={{ position: 'absolute', left: 48, top: 5, width: 38, height: 11, borderRadius: 6, background: '#000' }} />
            <div style={{ position: 'absolute', left: 10, top: 24, display: 'flex', alignItems: 'center', gap: 5, font: `600 9px ${APPLE}` }}><AgentIcon id={id} size={13} />{name}</div>
            <div style={{ position: 'absolute', right: 8, left: 26, top: 50, padding: '5px 7px', borderRadius: 10, background: dark ? '#2a2a2e' : '#f0f0f2' }}>{typed || ' '}</div>
            {conn && <div style={{ position: 'absolute', left: 8, top: 104, transform: 'scale(.78)', transformOrigin: '0 0' }}><ConnPill dark={dark} small /></div>}
            {steps > 1 && <div style={{ position: 'absolute', left: 10, right: 20, top: 128 }}><Bars n={Math.min(4, steps - 1)} color={dark ? 'rgba(255,255,255,.18)' : 'rgba(0,0,0,.12)'} h={5} gap={6} /></div>}
          </div>
        </div>
      </div>
    );
  } else {
    body = (
      <div style={{ position: 'absolute', inset: '34px 0 0 0', font: `400 12px/1.45 ${APPLE}`, color: fg }}>
        <div style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: 92, borderRight: `1px solid ${sub}`, padding: 10 }}><Bars n={7} color={sub} h={6} gap={10} /></div>
        <div style={{ position: 'absolute', left: 112, right: 18, top: 16, display: 'flex', flexDirection: 'column', gap: 9 }}>
          <div style={{ alignSelf: 'flex-end', maxWidth: 260, padding: '7px 11px', borderRadius: 13, background: dark ? '#2a2a2e' : '#f1f1f3' }}>{typed || ' '}</div>
          {conn && <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}><AgentIcon id={id} size={20} /><div style={{ display: 'flex', flexDirection: 'column', gap: 6, flex: 1 }}><ConnPill dark={dark} />{TOOLS.slice(0, Math.min(steps, 4)).map((s, i) => <div key={i} style={{ font: `400 10.5px ${MONO}`, color: mute }}>✓ {s}</div>)}</div></div>}
        </div>
        <div style={{ position: 'absolute', left: 112, right: 18, bottom: 12, height: 34, borderRadius: 12, boxShadow: `inset 0 0 0 1px ${sub}`, background: dark ? 'rgba(255,255,255,.04)' : '#fff' }}><div style={{ position: 'absolute', right: 6, top: 6, width: 22, height: 22, borderRadius: 11, background: fg }} /></div>
      </div>
    );
  }
  return <div style={{ position: 'relative', width: 480, height: 300, borderRadius: 14, overflow: 'hidden', background: bg }}>{bar}{body}</div>;
};

// generations: 1, 2, 4, 8, 16, 32 windows; each new window splits off its parent
const GENS = [[1, 1, 1.5], [1, 2, 1.25], [2, 2, 0.95], [2, 4, 0.72], [4, 4, 0.56], [4, 8, 0.4]]; // [rows, cols, scale]
const genOf = (k) => (k === 0 ? 0 : Math.floor(Math.log2(k)) + 1);
const slotOf = (k, g) => { // children land next to their parent
  if (g === 0) return 0;
  const half = 1 << (g - 1);
  return k < half ? 2 * slotOf(k, g - 1) : 2 * slotOf(k - half, g - 1) + 1;
};
const layoutPos = (k, g) => {
  const [rows, cols, s] = GENS[g], s2 = slotOf(k, g), r = Math.floor(s2 / cols), c = s2 % cols;
  const w = 480 * s, h = 300 * s, gx = 22 * Math.max(s, 0.6), gy = 22 * Math.max(s, 0.6);
  return [960 + (c - (cols - 1) / 2) * (w + gx), 570 + (r - (rows - 1) / 2) * (h + gy), s];
};
const SWARM_AT = 196, GEN = 13;
const SwarmLayer = ({ f }) => {
  if (f < SWARM_AT - 2) return null;
  return (
    <AbsoluteFill>
      {SWARM.map((a, k) => {
        const born = genOf(k);
        const birthF = SWARM_AT + born * GEN;
        if (f < birthF) return null;
        // walk generations: position eases from layout(g-1) to layout(g) at each split
        let pos = born === 0 ? layoutPos(0, 0) : layoutPos(k - (1 << (born - 1)), born - 1); // start on the parent
        for (let g = born; g < GENS.length; g++) {
          const p = sp(f, SWARM_AT + g * GEN, { damping: 20, stiffness: 140 });
          if (p <= 0) break;
          const to = layoutPos(k, g);
          pos = pos.map((v, i) => v + (to[i] - v) * p);
        }
        const fin = layoutPos(k, GENS.length - 1), dist = Math.hypot(fin[0] - 960, (fin[1] - 570) * 1.6) / 900;
        const i0 = LAP + 2 + dist * 14, into = lerp(f, i0, i0 + 20, 0, 1, Easing.bezier(0.5, 0, 0.8, 0.3));
        const x = pos[0] + (975 - pos[0]) * into, y = pos[1] + (430 - pos[1]) * into, s = pos[2] * (1 - into * 0.9);
        const appear = born === 0 ? lerp(f, SWARM_AT - 2, SWARM_AT + 6, 0, 1) : 1;
        const t = f - birthF + 24 + ((k * 13) % 30);
        return (
          <div key={k} style={{ position: 'absolute', left: 0, top: 0, width: 480, height: 300, transform: `translate(${x - 240}px, ${y - 150}px) scale(${s})`, opacity: appear * (into > 0.8 ? lerp(into, 0.8, 1, 1, 0, Easing.linear) : 1), zIndex: 100 - born, borderRadius: 14, boxShadow: '0 0 0 1px rgba(255,255,255,.1), 0 30px 60px -20px rgba(0,0,0,.8)' }}>
            <MiniApp a={a} t={t} />
          </div>
        );
      })}
    </AbsoluteFill>
  );
};

const LAP = 312; // LAP: story frame where the laptop rises and the cards fly into it

// ======================================================================
// macOS screen content: Safari booking -> un-fullscreen -> Messages
// ======================================================================
const WALL = 'radial-gradient(120% 90% at 20% 10%, #3b5bff 0%, #1b2a8f 35%, #0b0f2e 70%, #05060f 100%)';
const DockIcon = ({ kind, size = 64 }) => {
  const r = size * 0.23, base = { width: size, height: size, borderRadius: r, position: 'relative', overflow: 'hidden', boxShadow: '0 2px 6px rgba(0,0,0,.35), inset 0 0 0 0.5px rgba(255,255,255,.25)' };
  if (kind === 'finder') return <div style={{ ...base, background: 'linear-gradient(90deg,#1e7cf2 50%,#c9e4ff 50%)' }}><i style={{ position: 'absolute', left: '30%', top: '30%', width: 5, height: 12, background: '#0b2a55', borderRadius: 3 }} /><i style={{ position: 'absolute', left: '64%', top: '30%', width: 5, height: 12, background: '#0b2a55', borderRadius: 3 }} /><i style={{ position: 'absolute', left: '28%', top: '62%', width: '44%', height: 6, borderBottom: '3px solid #0b2a55', borderRadius: '0 0 50% 50%' }} /></div>;
  if (kind === 'safari') return <div style={{ ...base, background: '#fff', display: 'grid', placeItems: 'center' }}><div style={{ width: size * 0.8, height: size * 0.8, borderRadius: '50%', background: 'radial-gradient(circle,#36c2ff,#1a6bf0)', display: 'grid', placeItems: 'center' }}><div style={{ width: 6, height: size * 0.6, background: 'linear-gradient(#ff3b30 50%,#fff 50%)', transform: 'rotate(45deg)', borderRadius: 3 }} /></div></div>;
  if (kind === 'messages') return <div style={{ ...base, background: 'linear-gradient(#5cf777,#0abf2f)', display: 'grid', placeItems: 'center' }}><div style={{ width: size * 0.62, height: size * 0.5, borderRadius: '50%', background: '#fff' }} /></div>;
  if (kind === 'mail') return <div style={{ ...base, background: 'linear-gradient(#5fb8ff,#1468ef)', display: 'grid', placeItems: 'center' }}><div style={{ width: size * 0.62, height: size * 0.42, background: '#fff', borderRadius: 4, clipPath: 'polygon(0 0,50% 55%,100% 0,100% 100%,0 100%)' }} /></div>;
  if (kind === 'calendar') return <div style={{ ...base, background: '#fff', textAlign: 'center' }}><div style={{ font: `600 ${size * 0.17}px ${APPLE}`, color: '#ff3b30', marginTop: size * 0.1 }}>FRI</div><div style={{ font: `300 ${size * 0.46}px/1 ${APPLE}`, color: '#111' }}>13</div></div>;
  if (kind === 'notes') return <div style={{ ...base, background: 'linear-gradient(#ffd84d 26%,#fff 26%)' }} />;
  if (kind === 'openuse') return <div style={{ ...base, background: '#0b0d12', display: 'grid', placeItems: 'center' }}><OUMark size={size * 0.34} /></div>;
  return <div style={base} />;
};
const DOCK = ['finder', 'safari', 'messages', 'mail', 'calendar', 'notes', 'openuse'];
// dock geometry in screen coords (1600x1000)
const DOCK_X0 = 800 - (DOCK.length * 74) / 2 + 5, DOCK_Y = 922;
const dockPos = (k) => [DOCK_X0 + DOCK.indexOf(k) * 74 + 32, DOCK_Y + 32];

const BookingPage = ({ f, K }) => {
  // fixed 1560x852 layout, same as before
  const days = [['Thu', '12'], ['Fri', '13'], ['Sat', '14'], ['Sun', '15']], times = ['6:30', '7:00', '7:30', '8:00'];
  const name = 'Alex Kim'.slice(0, Math.floor(lerp(f, K.name + 4, K.name + 22, 0, 8, Easing.linear)));
  const confirm = pop(f, K.btn + 8);
  return (
    <div style={{ position: 'absolute', inset: 0, background: '#fbfcfd' }}>
      <div style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: 640, background: 'linear-gradient(160deg,#101a3d,#0b0d12 70%)', overflow: 'hidden' }}>
        {[0, 1, 2].map((i) => <div key={i} style={{ position: 'absolute', left: 110 + i * 150, top: 470 + (i % 2) * 90, width: 220, height: 220, borderRadius: '50%', boxShadow: 'inset 0 0 0 2px rgba(255,255,255,.12)', background: 'radial-gradient(circle at 40% 35%, rgba(255,255,255,.14), rgba(255,255,255,.02) 70%)' }} />)}
        <div style={{ position: 'absolute', left: 64, top: 80, font: `400 104px/1 Georgia, serif`, color: '#fff', letterSpacing: '-0.03em' }}>Bellwether</div>
        <div style={{ position: 'absolute', left: 68, top: 206, font: `500 17px ${MONO}`, letterSpacing: '.12em', color: 'rgba(255,255,255,.55)' }}>SEASONAL KITCHEN · TABLES FOR TONIGHT</div>
      </div>
      {[['DATE', 150], ['TIME', 302], ['GUESTS', 432], ['NAME', 562]].map(([l, y]) => <div key={l} style={{ position: 'absolute', left: 760, top: y - 6, font: `500 15px ${MONO}`, letterSpacing: '.12em', color: '#6b7280' }}>{l}</div>)}
      {days.map(([d, n], i) => <Chip key={d} f={f} at={K.fri} x={760 + i * 176} y={180} w={160} h={84} label={d} sub={n} on={i === 1 && f >= K.fri} />)}
      {times.map((t, i) => <Chip key={t} f={f} at={K.time} x={760 + i * 176} y={332} w={160} h={64} label={t} on={i === 1 && f >= K.time} />)}
      {[1, 2, 3, 4].map((g, i) => <Chip key={g} f={f} at={K.two} x={760 + i * 92} y={462} w={80} h={64} label={g} on={g === 2 && f >= K.two} />)}
      <div style={{ position: 'absolute', left: 760, top: 592, width: 720, height: 64, borderRadius: 14, background: '#fff', boxShadow: f >= K.name && f < K.btn ? `inset 0 0 0 2px ${C.acc}, 0 0 0 5px rgba(61,92,255,.15)` : 'inset 0 0 0 1.5px #dfe3ea', font: `500 24px/64px ${SANS}`, color: '#0b0d12', padding: '0 20px' }}>{name}</div>
      <div style={{ position: 'absolute', left: 760, top: 700, width: 720, height: 76, borderRadius: 16, background: C.acc, color: '#fff', display: 'grid', placeItems: 'center', font: `600 25px ${SANS}`, transform: `scale(${pressAt(f, [K.btn]) ? 0.97 : 1})` }}>Reserve table</div>
      {confirm > 0.01 && (
        <AbsoluteFill style={{ background: `rgba(11,13,18,${0.35 * Math.min(1, confirm)})`, alignItems: 'center', justifyContent: 'center' }}>
          <div style={{ width: 620, padding: '48px 50px', borderRadius: 26, background: '#fff', transform: `scale(${0.85 + 0.15 * confirm})`, opacity: Math.min(1, confirm * 1.5), textAlign: 'center', boxShadow: '0 50px 100px -30px rgba(0,0,0,.5)' }}>
            <div style={{ width: 84, height: 84, borderRadius: 42, background: C.acc, margin: '0 auto 24px', display: 'grid', placeItems: 'center' }}><svg width="44" height="44" viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" /></svg></div>
            <div style={{ font: `600 46px ${SANS}`, letterSpacing: '-0.03em', color: '#0b0d12' }}>You’re booked</div>
            <div style={{ font: `400 23px ${SANS}`, color: '#3a404c', marginTop: 10 }}>Friday 13 · 7:00 PM · 2 guests</div>
          </div>
        </AbsoluteFill>
      )}
    </div>
  );
};

// Laptop screen before the agent starts: openuse flips on as the agents land. f is negative (counts up to 0).
const ON_AT = -58;
const OpenUseHome = ({ f }) => {
  const on = f < ON_AT ? 0 : pop(f, ON_AT);
  return (
    <AbsoluteFill style={{ background: WALL }}>
      <div style={{ position: 'absolute', left: 0, right: 0, top: 0, height: 30, background: 'rgba(12,16,40,.35)', display: 'flex', alignItems: 'center', gap: 22, padding: '0 18px', font: `500 15px ${APPLE}`, color: '#fff' }}>
        <span style={{ fontSize: 17 }}></span><b>openuse</b><span>File</span><span>Edit</span><span>Window</span>
        <span style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 8 }}><OUMark size={12} />Fri 6:41 PM</span>
      </div>
      <div style={{ position: 'absolute', left: DOCK_X0 - 10, top: DOCK_Y - 10, width: DOCK.length * 74 + 10, height: 84, borderRadius: 26, background: 'rgba(255,255,255,.18)', boxShadow: 'inset 0 0 0 1px rgba(255,255,255,.28)', display: 'flex', alignItems: 'center', gap: 10, padding: '0 10px' }}>
        {DOCK.map((k) => <div key={k} style={{ position: 'relative' }}><DockIcon kind={k} />{k === 'openuse' && <i style={{ position: 'absolute', left: 29, bottom: -9, width: 5, height: 5, borderRadius: 3, background: 'rgba(255,255,255,.85)' }} />}</div>)}
      </div>
      <div style={{ position: 'absolute', left: 400, top: 230, width: 800, height: 470, borderRadius: 22, background: '#0e1015', boxShadow: `0 0 0 1px ${on > 0.5 ? 'rgba(129,150,255,.7)' : 'rgba(255,255,255,.14)'}, 0 40px 100px rgba(0,0,0,.6), 0 0 ${120 * on}px rgba(61,92,255,${0.5 * on})` }}>
        {['#ff5f57', '#febc2e', '#28c840'].map((c, i) => <i key={c} style={{ position: 'absolute', left: 20 + i * 20, top: 20, width: 12, height: 12, borderRadius: 6, background: c }} />)}
        <div style={{ position: 'absolute', left: 0, right: 0, top: 86, display: 'flex', justifyContent: 'center' }}><Switch on={Math.min(1, Math.max(0, on))} w={240} h={130} /></div>
        <div style={{ position: 'absolute', left: 0, right: 0, top: 250, textAlign: 'center', font: `600 54px ${SANS}`, letterSpacing: '-0.04em', color: '#f4f6fb' }}>openuse</div>
        <div style={{ position: 'absolute', left: 0, right: 0, top: 356, display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 14, font: `500 24px ${SANS}`, color: '#f4f6fb', opacity: Math.min(1, Math.max(0, f < ON_AT + 8 ? 0 : sp(f, ON_AT + 8))) }}>
          <AgentMark id="grokbot" size={40} radius={11} />Grok Bot<span style={{ display: 'flex', alignItems: 'center', gap: 7, font: `500 17px ${MONO}`, color: 'rgba(244,246,251,.45)' }}><CloudGlyph size={17} color="rgba(244,246,251,.45)" />connected</span>
        </div>
      </div>
    </AbsoluteFill>
  );
};

const MSG = 'Booked Bellwether for Friday at 7! Table for 2';
const ScreenContent = ({ f }) => {
  // timeline (local to laptop scene)
  const K = { fri: 22, time: 40, two: 56, name: 68, btn: 100 };
  const FS0 = 172, FS1 = 198; // de-fullscreen
  const fs = lerp(f, FS0, FS1, 0, 1, IO);
  const win = { x: 70 * fs, y: 60 * fs, w: 1600 - 640 * fs, h: 1000 - 380 * fs };
  // page cursor in page coords (1560x852)
  const pageCur = track(f, [[0, 1300, 800], [8, 1300, 800], [20, 1016, 222], [28, 1016, 222], [38, 1016, 364], [46, 1016, 364], [54, 892, 494], [60, 892, 494], [66, 900, 624], [92, 900, 624], [98, 1120, 736], [160, 1120, 736]]);
  const chromeH = 52 * (fs > 0 ? 1 : 1), pageScale = win.w / 1560, pageH = 852 * pageScale;
  // convert to screen coords
  let cur = [win.x + pageCur[0] * pageScale, win.y + chromeH + pageCur[1] * pageScale];
  const [mx, my] = dockPos('messages');
  const MS = { open: 226, input: 252, type0: 258, type1: 292, send: 298 };
  const msgWin = { x: 640, y: 210, w: 820, h: 560 };
  if (f > FS1) cur = track(f, [[FS1, cur[0], cur[1]], [222, mx, my - 6], [244, mx, my - 6], [MS.input - 2, msgWin.x + 520, msgWin.y + 512], [400, msgWin.x + 520, msgWin.y + 512]]);
  const msgOpen = f >= MS.open ? sp(f, MS.open, { damping: 18, stiffness: 140 }) : 0;
  const typed = MSG.slice(0, Math.floor(lerp(f, MS.type0, MS.type1, 0, MSG.length, Easing.linear)));
  const sentP = f >= MS.send ? pop(f, MS.send) : 0;
  const bounce = f >= MS.open - 2 && f < MS.open + 24 ? Math.abs(Math.sin(((f - MS.open + 2) / 26) * Math.PI * 2)) * 18 : 0;
  return (
    <div style={{ position: 'relative', width: 1600, height: 1000, overflow: 'hidden', background: WALL, fontFamily: APPLE }}>
      {/* menu bar */}
      <div style={{ position: 'absolute', left: 0, right: 0, top: 0, height: 30, background: 'rgba(12,16,40,.35)', backdropFilter: 'blur(20px)', display: 'flex', alignItems: 'center', gap: 22, padding: '0 18px', font: `500 15px ${APPLE}`, color: '#fff', opacity: fs }}>
        <span style={{ fontSize: 17 }}></span><b>{f > MS.open ? 'Messages' : 'Safari'}</b><span>File</span><span>Edit</span><span>View</span><span>Window</span>
        <span style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 8 }}><OUMark size={12} />Fri 6:42 PM</span>
      </div>
      {/* dock */}
      <div style={{ position: 'absolute', left: DOCK_X0 - 10, top: DOCK_Y - 10, width: DOCK.length * 74 + 10, height: 84, borderRadius: 26, background: 'rgba(255,255,255,.18)', boxShadow: 'inset 0 0 0 1px rgba(255,255,255,.28)', backdropFilter: 'blur(24px)', display: 'flex', alignItems: 'center', gap: 10, padding: '0 10px', opacity: fs }}>
        {DOCK.map((k) => <div key={k} style={{ transform: `translateY(${k === 'messages' ? -bounce : 0}px)`, position: 'relative' }}><DockIcon kind={k} />{(k === 'safari' || (k === 'messages' && f >= MS.open)) && <i style={{ position: 'absolute', left: 29, bottom: -9, width: 5, height: 5, borderRadius: 3, background: 'rgba(255,255,255,.85)' }} />}</div>)}
      </div>
      {/* safari window */}
      <div style={{ position: 'absolute', left: win.x, top: win.y, width: win.w, height: 1000 * (1 - fs) + (chromeH + pageH) * fs, borderRadius: 12 * fs, overflow: 'hidden', boxShadow: fs ? `0 30px 80px rgba(0,0,0,${0.5 * fs}), 0 0 0 0.5px rgba(0,0,0,.5)` : 'none', background: '#fff' }}>
        <div style={{ height: chromeH, background: '#f6f6f6', borderBottom: '1px solid #ddd', display: 'flex', alignItems: 'center', gap: 10, padding: '0 16px' }}>
          {['#ff5f57', '#febc2e', '#28c840'].map((c) => <i key={c} style={{ width: 12, height: 12, borderRadius: 6, background: c, display: 'block', opacity: fs }} />)}
          <div style={{ margin: '0 auto', width: '46%', height: 32, borderRadius: 9, background: '#e9e9ea', font: `400 14px/32px ${APPLE}`, color: '#333', textAlign: 'center' }}>bellwether.example</div>
        </div>
        <div style={{ position: 'absolute', left: 0, top: chromeH, bottom: 0, width: 640 * pageScale, background: '#0b0d12' }} />
        <div style={{ position: 'absolute', left: 0, top: chromeH, width: 1560, height: 852, transform: `scale(${pageScale})`, transformOrigin: '0 0' }}><BookingPage f={f} K={K} /></div>
      </div>
      {/* messages window */}
      {msgOpen > 0.01 && (
        <div style={{ position: 'absolute', left: msgWin.x, top: msgWin.y, width: msgWin.w, height: msgWin.h, borderRadius: 14, overflow: 'hidden', background: '#fff', boxShadow: '0 40px 100px rgba(0,0,0,.55), 0 0 0 0.5px rgba(0,0,0,.5)', transform: `translate(${(1 - msgOpen) * (mx - msgWin.x - msgWin.w / 2)}px, ${(1 - msgOpen) * (my - msgWin.y - msgWin.h / 2)}px) scale(${0.1 + 0.9 * msgOpen})`, opacity: Math.min(1, msgOpen * 1.6) }}>
          <div style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: 260, background: '#f2f2f4', borderRight: '1px solid #ddd', padding: '50px 10px' }}>
            {['#ff5f57', '#febc2e', '#28c840'].map((c, i) => <i key={c} style={{ position: 'absolute', left: 16 + i * 20, top: 16, width: 12, height: 12, borderRadius: 6, background: c }} />)}
            {[['Sam', 'dinner friday?', true], ['Mom', 'Call me when you land', false], ['Jordan', 'lol yes', false]].map(([n, m, sel]) => (
              <div key={n} style={{ display: 'flex', gap: 10, padding: '10px', borderRadius: 10, background: sel ? '#0a84ff' : 'none', color: sel ? '#fff' : '#111', marginBottom: 2 }}>
                <div style={{ width: 38, height: 38, borderRadius: 19, background: sel ? 'rgba(255,255,255,.3)' : 'linear-gradient(#b6bac3,#8c919c)', display: 'grid', placeItems: 'center', color: '#fff', font: `600 16px ${APPLE}` }}>{n[0]}</div>
                <div><div style={{ font: `600 15px ${APPLE}` }}>{n}</div><div style={{ font: `400 14px ${APPLE}`, opacity: 0.75 }}>{n === 'Sam' && sentP > 0.5 ? 'Booked Bellwether…' : m}</div></div>
              </div>
            ))}
          </div>
          <div style={{ position: 'absolute', left: 260, right: 0, top: 0, height: 52, borderBottom: '1px solid #eee', font: `500 15px/52px ${APPLE}`, color: '#111', paddingLeft: 20 }}><span style={{ color: '#999' }}>To:</span> Sam</div>
          <div style={{ position: 'absolute', left: 280, right: 20, top: 80, display: 'flex', flexDirection: 'column', gap: 8, font: `400 17px/1.35 ${APPLE}` }}>
            <div style={{ alignSelf: 'flex-start', padding: '9px 14px', borderRadius: 18, background: '#e9e9eb', color: '#111' }}>dinner friday?</div>
            {sentP > 0.01 && <div style={{ alignSelf: 'flex-end', maxWidth: 380, padding: '9px 14px', borderRadius: 18, background: '#0a84ff', color: '#fff', transform: `translateY(${(1 - sentP) * 30}px) scale(${0.8 + 0.2 * sentP})`, transformOrigin: '100% 100%' }}>{MSG}</div>}
            {f > MS.send + 14 && <div style={{ alignSelf: 'flex-end', font: `500 12px ${APPLE}`, color: '#8e8e93' }}>Delivered</div>}
          </div>
          <div style={{ position: 'absolute', left: 280, right: 20, bottom: 16, height: 38, borderRadius: 19, boxShadow: f >= MS.input && f < MS.send ? 'inset 0 0 0 2px #0a84ff' : 'inset 0 0 0 1px #d4d4d8', font: `400 16px/38px ${APPLE}`, padding: '0 16px', color: typed && f < MS.send ? '#111' : '#a1a1a6', whiteSpace: 'nowrap', overflow: 'hidden' }}>{f < MS.send && typed ? typed : 'iMessage'}</div>
        </div>
      )}
      {f > 2 && <Cursor x={cur[0]} y={cur[1]} tag={<><Img src={staticFile('agents/grokbot.png')} style={{ width: 26, height: 26, borderRadius: 7, display: 'block', marginLeft: -5, boxShadow: '0 0 0 1.5px rgba(255,255,255,.85)' }} />Grok Bot</>} scale={1.6} press={pressAt(f, [K.fri, K.time, K.two, K.name, K.btn, 244, MS.input])} />}
      {f < 0 && <AbsoluteFill style={{ opacity: lerp(f, -10, 0, 1, 0, Easing.linear), transform: `scale(${lerp(f, -10, 0, 1, 1.06)})` }}><OpenUseHome f={f} /></AbsoluteFill>}
    </div>
  );
};

// ======================================================================
// CSS-3D MacBook Pro (Space Black, notch) with live screen
// ======================================================================
const KEY_ROWS = [[14, 0.55], [14, 1], [14, 1], [13, 1], [12, 1], [9, 1]];
const MacBook = ({ f, rotY, rotX }) => {
  const LW = 1460, LH = 940, BEZ = 18, TOP = 24, BD = 980, TH = 38, LT = 16;
  const EDGE = (t) => `rgb(${Math.round(74 - 36 * t)},${Math.round(75 - 36 * t)},${Math.round(80 - 37 * t)})`;
  const sw = LW - BEZ * 2, sh = LH - TOP - BEZ, sc = sw / 1600;
  return (
    <div style={{ position: 'absolute', left: 960 - LW / 2, top: 120, width: LW, height: LH, transformStyle: 'preserve-3d', transform: `rotateX(${rotX}deg) rotateY(${rotY}deg)`, transformOrigin: `50% 100%` }}>
      {/* lid back (aluminum) */}
      <div style={{ position: 'absolute', inset: 0, borderRadius: '30px 30px 14px 14px', background: 'linear-gradient(160deg,#3b3c41,#1f2023 60%,#141518)', transform: `translateZ(-${LT}px)` }} />
      {/* lid edge: dense rounded slices (corners) + flat side walls (straight runs) */}
      {Array.from({ length: LT - 1 }).map((_, i) => <div key={i} style={{ position: 'absolute', inset: 0, borderRadius: '30px 30px 14px 14px', background: EDGE(i / LT), transform: `translateZ(${-(i + 1)}px)` }} />)}
      <div style={{ position: 'absolute', left: 0, top: 30, width: LT, height: LH - 44, background: 'linear-gradient(90deg,#55565c,#2a2b2f)', transformOrigin: '0 50%', transform: 'rotateY(90deg)' }} />
      <div style={{ position: 'absolute', left: LW, top: 30, width: LT, height: LH - 44, background: 'linear-gradient(90deg,#55565c,#2a2b2f)', transformOrigin: '0 50%', transform: 'rotateY(90deg)' }} />
      <div style={{ position: 'absolute', left: 30, top: 0, width: LW - 60, height: LT, background: 'linear-gradient(180deg,#5a5b61,#2a2b2f)', transformOrigin: '50% 0', transform: 'rotateX(-90deg)' }} />
      {/* lid front: bezel + screen */}
      <div style={{ position: 'absolute', inset: 0, borderRadius: '30px 30px 14px 14px', background: '#050506', boxShadow: 'inset 0 0 0 2px #3a3b40, inset 0 0 0 3px #0a0a0b' }}>
        <div style={{ position: 'absolute', left: BEZ, top: TOP, width: sw, height: sh, borderRadius: '12px 12px 4px 4px', overflow: 'hidden', background: '#000' }}>
          <div style={{ width: 1600, height: 1000, transform: `scale(${sc})`, transformOrigin: '0 0' }}><ScreenContent f={f} /></div>
          <div style={{ position: 'absolute', inset: 0, background: 'linear-gradient(118deg, rgba(255,255,255,.10) 0%, rgba(255,255,255,.03) 28%, transparent 42%)', pointerEvents: 'none' }} />
          {/* agent-in-control ring: soft blue glow around the screen edge while Grok Bot drives */}
          <div style={{ position: 'absolute', inset: 0, borderRadius: '12px 12px 4px 4px', pointerEvents: 'none', opacity: lerp(f, 0, 18, 0, 1) * (0.88 + 0.12 * Math.sin(f / 14)), boxShadow: 'inset 0 0 0 4px rgba(92,124,255,.95), inset 0 0 28px 8px rgba(61,92,255,.55), inset 0 0 90px 10px rgba(61,92,255,.22)' }} />
        </div>
        {/* notch */}
        <div style={{ position: 'absolute', left: LW / 2 - 92, top: TOP - 1, width: 184, height: 30, background: '#050506', borderRadius: '0 0 14px 14px' }}><i style={{ position: 'absolute', left: 86, top: 9, width: 11, height: 11, borderRadius: 6, background: 'radial-gradient(circle at 40% 40%, #2a3350, #07080c 70%)' }} /></div>
      </div>
      {/* hinge */}
      <div style={{ position: 'absolute', left: 120, right: 120, top: LH - 6, height: 14, borderRadius: 7, background: 'linear-gradient(#141518,#2b2c30)' }} />
      {/* base: hangs from the hinge and folds flat toward the viewer */}
      <div style={{ position: 'absolute', left: -20, top: LH, width: LW + 40, height: BD, transformStyle: 'preserve-3d', transformOrigin: '50% 0', transform: 'rotateX(80deg)' }}>
        <div style={{ position: 'absolute', inset: 0, borderRadius: '10px 10px 34px 34px', background: 'linear-gradient(180deg,#2f3034 0%,#26272b 55%,#1d1e21 100%)', boxShadow: 'inset 0 2px 0 rgba(255,255,255,.08)' }}>
          {/* speaker grilles */}
          {[60, LW + 40 - 60 - 110].map((x) => <div key={x} style={{ position: 'absolute', left: x, top: 60, width: 110, height: 470, backgroundImage: 'radial-gradient(circle, #0c0c0e 1.6px, transparent 2px)', backgroundSize: '9px 9px', opacity: 0.9 }} />)}
          {/* keyboard well */}
          <div style={{ position: 'absolute', left: 200, right: 200, top: 50, height: 500, borderRadius: 12, background: '#0b0b0d', padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
            {KEY_ROWS.map(([n, hgt], r) => (
              <div key={r} style={{ display: 'flex', gap: 10, height: 70 * hgt }}>
                {Array.from({ length: n }).map((_, k) => {
                  const wide = (r === 5 && k === 4) ? 5.2 : (r > 0 && (k === 0 || k === n - 1)) ? 1.5 : 1;
                  return <div key={k} style={{ flex: wide, borderRadius: 7, background: 'linear-gradient(180deg,#1b1b1e,#121214)', boxShadow: 'inset 0 1px 0 rgba(255,255,255,.07), 0 1px 0 #000' }} />;
                })}
              </div>
            ))}
          </div>
          {/* trackpad */}
          <div style={{ position: 'absolute', left: '50%', marginLeft: -340, top: 590, width: 680, height: 340, borderRadius: 18, background: 'linear-gradient(180deg,#2b2c30,#232427)', boxShadow: 'inset 0 0 0 1.5px #3a3b40, inset 0 2px 0 rgba(255,255,255,.05)' }} />
        </div>
        {/* base thickness: rounded slices for the corners, flat walls for the long sides, dark bottom */}
        {Array.from({ length: TH }).map((_, i) => <div key={i} style={{ position: 'absolute', inset: 0, borderRadius: '10px 10px 34px 34px', background: EDGE(i / TH), transform: `translateZ(${-(i + 1)}px)` }} />)}
        <div style={{ position: 'absolute', inset: 0, borderRadius: '10px 10px 34px 34px', background: '#0d0e10', transform: `translateZ(-${TH + 1}px)` }} />
        {[0, LW + 40].map((x) => <div key={x} style={{ position: 'absolute', left: x, top: 10, width: TH, height: BD - 44, background: 'linear-gradient(90deg,#4a4b50,#1c1d20)', transformOrigin: '0 50%', transform: 'rotateY(90deg)' }} />)}
        <div style={{ position: 'absolute', left: 34, right: 34, top: BD, height: TH, transformOrigin: '50% 0', transform: 'rotateX(-90deg)', background: 'linear-gradient(180deg,#4a4b50,#1a1b1e)' }}>
          <div style={{ position: 'absolute', left: '50%', marginLeft: -60, top: 0, width: 120, height: 6, borderRadius: '0 0 8px 8px', background: '#141518' }} />
        </div>
      </div>
    </div>
  );
};

// eased keyframes over arrays: keys = [[frame, [values...]], ...]
function keys(f, ks) {
  if (f <= ks[0][0]) return ks[0][1];
  for (let i = 1; i < ks.length; i++) {
    const [f1, v1] = ks[i], [f0, v0] = ks[i - 1];
    if (f <= f1) { const t = IO((f - f0) / Math.max(1, f1 - f0)); return v0.map((v, j) => v + (v1[j] - v) * t); }
  }
  return ks[ks.length - 1][1];
}

// laptop-local timeline (L = 0 when the laptop starts rising)
const SCR = 92;          // L where the agent starts working (screen frame 0)
const LAP_LEN = 470;     // laptop part length
// camera [scale, rotY, rotX, tx, ty]
const lapCam = (L) => keys(L, [
  [0, [0.6, -26, 16, 0, 60]],
  [52, [0.6, -26, 16, 0, 60]],
  [110, [0.72, -14, 11, 10, 92]],    // working distance: whole lid in frame, screen readable
  [SCR + 160, [0.73, -12, 11, 10, 92]],
  [SCR + 205, [0.73, -18, 12, 24, 80]], // de-fullscreen: ease back a touch so the desktop reads
  [SCR + 330, [0.74, -17, 12, 24, 78]],
  [LAP_LEN, [0.6, -24, 16, 0, 90]],
]);
const lapRise = (L) => sp(L, 0, { damping: 24, stiffness: 70 });
// top centre of the laptop screen in frame coords (it sits on the rotateY axis, so only rotX moves it)
const screenTop = (L) => {
  const [S, , rotX, tx, ty] = lapCam(L);
  const th = (rotX * Math.PI) / 180, py = 1000 - 916 * Math.cos(th), z = -916 * Math.sin(th);
  const yc = 432 + ((py - 432) * 2600) / (2600 - z);
  return [960 + tx, 540 + (yc - 540) * S + ty + (1 - lapRise(L)) * 900];
};
const LaptopLayer = ({ L }) => {
  const sf = L - SCR;
  const [S, rotY, rotX, tx, ty] = lapCam(L);
  const rise = lapRise(L);
  const fadeOut = lerp(L, LAP_LEN - 34, LAP_LEN - 4, 1, 0, Easing.linear);
  const glow = lerp(L, 30, 70, 0, 1);
  const drift = Math.sin(L / 90) * 1.2;
  return (
    <AbsoluteFill style={{ overflow: 'hidden', opacity: fadeOut }}>
      <div style={{ position: 'absolute', left: 960 - 900, top: 780, width: 1800, height: 500, borderRadius: '50%', background: `radial-gradient(closest-side, rgba(61,92,255,${0.2 * glow}), transparent)` }} />
      <AbsoluteFill style={{ perspective: 2600, perspectiveOrigin: '50% 40%', transform: `translate(${tx}px, ${ty + (1 - rise) * 900}px) scale(${S})`, transformOrigin: '50% 50%' }}>
        <div style={{ position: 'absolute', inset: 0, transformStyle: 'preserve-3d', transform: 'translateY(-60px)' }}>
          <MacBook f={sf} rotY={rotY + drift} rotX={rotX} />
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

// ======================================================================
// Switch: side by side. Grok Bot said sorry; you flip it on in openuse;
// Grok Bot answers again. Then one slow zoom into the new reply.
// ======================================================================
const CloudGlyph = ({ size = 18, color = 'currentColor' }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" style={{ display: 'block', flex: 'none' }}><path d="M7.2 18.5h10.2a4.1 4.1 0 0 0 .5-8.17A6 6 0 0 0 6.5 9.3a4.6 4.6 0 0 0 .7 9.2z" fill="none" stroke={color} strokeWidth="1.8" strokeLinejoin="round" /></svg>
);
const SURE = 'Sure, I’ll take care of it.';
const SW = { in: 12, cur: 14, press: 42, typing: 52, reply: 66, zoom: 76, zoom1: 112, len: 150 };
const GS = 0.6, GW = W * GS, GH = H * GS, PW = 640, GAPX = 50;
const GX = (1920 - (GW + GAPX + PW)) / 2, GY = (1080 - GH) / 2, PX = GX + GW + GAPX;
const ROW = { x: PX + 28, y: GY + 48 + 132, w: PW - 56, h: 108 };
const KNOB = [ROW.x + ROW.w - 24 - 64, ROW.y + ROW.h / 2]; // switch centre
const REPLY = [505, 318]; // centre of the new reply, in Grok Bot window coords (measured from stills)
const ZOOM = 3.2;

const AgentRow = ({ id, name, on, sub, y, dim, big }) => (
  <div style={{ position: 'absolute', left: 28, top: y, width: PW - 56, height: big ? 108 : 70, borderRadius: 16, background: C.panel2, opacity: dim ? 0.42 : 1, boxShadow: `0 0 0 ${on > 0.5 ? 1.5 : 1}px ${on > 0.5 ? 'rgba(61,92,255,.75)' : C.line}, 0 0 ${70 * on}px rgba(61,92,255,${0.22 * on})`, display: 'flex', alignItems: 'center', gap: big ? 18 : 14, padding: big ? '0 24px' : '0 20px' }}>
    <AgentIcon id={id} size={big ? 56 : 38} />
    <div>
      <div style={{ font: `600 ${big ? 27 : 20}px ${SANS}`, letterSpacing: '-0.02em', color: C.text }}>{name}</div>
      {sub && <div style={{ font: `400 16px ${MONO}`, color: on > 0.5 ? C.accHi : C.faint, marginTop: 5 }}>{sub}</div>}
    </div>
    <div style={{ marginLeft: 'auto' }}><Switch on={on} w={big ? 120 : 76} h={big ? 66 : 42} /></div>
  </div>
);

const SwitchScene = () => {
  const f = useCurrentFrame();
  const enter = lerp(f, 0, SW.in, 0, 1, Easing.linear);
  const on = f < SW.press ? 0 : Math.min(1, Math.max(0, pop(f, SW.press)));
  const [cx, cy] = track(f, [[0, 1560, 930], [SW.cur, 1560, 930], [SW.press - 4, KNOB[0] - 6, KNOB[1] - 2], [SW.press + 30, KNOB[0] - 6, KNOB[1] - 2], [SW.press + 50, KNOB[0] + 60, KNOB[1] + 140]]);
  const typing = lerp(f, SW.typing, SW.typing + 4, 0, 1, Easing.linear) * lerp(f, SW.reply - 2, SW.reply + 2, 1, 0, Easing.linear);
  const extra = { o: sp(f, SW.reply), typing, body: <StreamCtx.Provider value={{ f, at: SW.reply + 2, rate: 0.5 }}><Say t={SURE} /></StreamCtx.Provider> };
  // zoom: the reply's centre glides to frame centre while scale grows geometrically
  const z = lerp(f, SW.zoom, SW.zoom1, 0, 1, IO);
  const rx = GX + REPLY[0] * GS, ry = GY + REPLY[1] * GS;
  const S = Math.pow(ZOOM, z), px = rx + (960 - rx) * z, py = ry + (540 - ry) * z;
  const tx = px - rx * S, ty = py - ry * S;
  const sideO = 1 - lerp(f, SW.zoom, SW.zoom + 24, 0, 1, Easing.linear);
  return (
    <AbsoluteFill style={{ overflow: 'hidden', opacity: enter }}>
      <div style={{ position: 'absolute', left: 0, top: 0, width: 1920, height: 1080, transformOrigin: '0 0', transform: `translate(${tx}px, ${ty}px) scale(${S})` }}>
        <div style={{ position: 'absolute', left: GX, top: GY, width: W, height: H, transformOrigin: '0 0', transform: `scale(${GS})` }}>
          <StreamCtx.Provider value={{ f: 1e9, at: 0, rate: 1 }}><GrokBotUI refuse="Sorry, I can’t see your computer." extra={extra} /></StreamCtx.Provider>
        </div>
        <div style={{ opacity: sideO }}>
          <Window w={PW} h={GH} style={{ left: PX, top: GY }} title={<div style={{ marginLeft: 14, display: 'flex', alignItems: 'center', gap: 10, font: `600 17px ${SANS}`, color: C.mute }}><OUMark size={13} />openuse</div>}>
            <div style={{ position: 'absolute', left: 28, top: 34, font: `600 34px ${SANS}`, letterSpacing: '-0.03em', color: C.text }}>Agents</div>
            <div style={{ position: 'absolute', left: 28, top: 84, font: `400 18px ${SANS}`, color: C.mute }}>Choose who can use this Mac.</div>
            <AgentRow big id="grokbot" name="Grok Bot" on={on} sub={on > 0.5 ? 'Can use this Mac' : 'Can’t see this Mac'} y={132} />
            <AgentRow id="chatgpt" name="ChatGPT" on={0} y={262} dim />
            <AgentRow id="devin" name="Devin" on={0} y={346} dim />
          </Window>
          <Cursor x={cx} y={cy} user press={pressAt(f, [SW.press - 2])} />
        </div>
      </div>
    </AbsoluteFill>
  );
};

// ======================================================================
// Work: Grok Bot drives the Mac (booking, then the text to Sam), sped up.
// ======================================================================
const WK = { lead: 10, rate: 1.5, len: 236 };
const WorkScene = () => {
  const L = useCurrentFrame();
  const sf = Math.max(0, (L - WK.lead) * WK.rate);
  const rise = sp(L, 0, { damping: 26, stiffness: 90 });
  const [S, rotY, rotX, tx, ty] = keys(sf, [[0, [0.7, -12, 11, 10, 50]], [160, [0.72, -12, 11, 10, 50]], [205, [0.73, -17, 12, 24, 40]], [340, [0.73, -17, 12, 24, 40]]]);
  return (
    <AbsoluteFill style={{ overflow: 'hidden' }}>
      <div style={{ position: 'absolute', left: 960 - 900, top: 780, width: 1800, height: 500, borderRadius: '50%', background: 'radial-gradient(closest-side, rgba(61,92,255,.2), transparent)' }} />
      <AbsoluteFill style={{ perspective: 2600, perspectiveOrigin: '50% 40%', transform: `translate(${tx}px, ${ty + (1 - rise) * 60}px) scale(${S * (0.96 + 0.04 * rise)})`, transformOrigin: '50% 50%' }}>
        <div style={{ position: 'absolute', inset: 0, transformStyle: 'preserve-3d', transform: 'translateY(-60px)' }}>
          <MacBook f={sf} rotY={rotY} rotX={rotX} />
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

// ======================================================================
// End card: typed like the intro. "Any agent," pause, "anywhere." then openuse.sh
// ======================================================================
const TAG1 = 'any agent,', TAG2 = ' anywhere.';
const EC = { pre: 0, t1: 16, t1e: 32, t2: 54, t2e: 70, brand: 84, len: 138 };
const EndCard = () => {
  const f = useCurrentFrame();
  const n1 = Math.floor(lerp(f, EC.t1, EC.t1e, 0, TAG1.length, Easing.linear));
  const n2 = Math.floor(lerp(f, EC.t2, EC.t2e, 0, TAG2.length, Easing.linear));
  const busy = (f >= EC.t1 && f < EC.t1e) || (f >= EC.t2 && f < EC.t2e);
  const caretOn = f < EC.brand + 10 && (busy || Math.floor(f / 8) % 2 === 0);
  const b = sp(f, EC.brand);
  return (
    <AbsoluteFill style={{ background: '#000', alignItems: 'center', justifyContent: 'center' }}>
      <div style={{ position: 'absolute', top: 330, width: '100%', textAlign: 'center', font: `500 56px/1 ${SANS}`, letterSpacing: '-0.03em', color: C.mute, opacity: lerp(f, EC.pre, EC.pre + 10, 0, 1), transform: `translateY(${-50 * b}px)` }}>Computer use for</div>
      <div style={{ position: 'relative', font: `600 124px/1 ${SANS}`, letterSpacing: '-0.045em', color: C.text, whiteSpace: 'nowrap', transform: `translateY(${-50 * b}px)` }}>
        <span style={{ visibility: 'hidden' }}>{TAG1 + TAG2}</span>
        <span style={{ position: 'absolute', left: 0, top: 0 }}>{TAG1.slice(0, n1)}<span style={{ color: '#5a78ff' }}>{TAG2.slice(0, n2)}</span><Caret on={caretOn} /></span>
      </div>
      <div style={{ position: 'absolute', top: 640, display: 'flex', alignItems: 'center', gap: 16, opacity: b, transform: `translateY(${(1 - b) * 14}px)`, font: `500 34px ${MONO}`, color: C.mute }}>
        <OUMark size={26} /><span style={{ color: C.text, font: `600 38px ${SANS}`, letterSpacing: '-0.03em' }}>openuse</span><span style={{ color: C.faint }}>·</span>openuse.sh
      </div>
    </AbsoluteFill>
  );
};

const SWITCH_AT = OPEN_LEN - 4;
const WORK_AT = SWITCH_AT + SW.len - 12;
const END_AT = WORK_AT + WK.len - 10;
const STORY_AT = SWITCH_AT;
const SCENES = [
  // [from, dur, Scene, inF, outF]
  [0, OPEN_LEN, Opening, 1, 1], [SWITCH_AT, SW.len, SwitchScene, 1, 12], [WORK_AT, WK.len, WorkScene, 12, 10], [END_AT, EC.len, EndCard, 10, 1],
];
export const DURATION = END_AT + EC.len;

export const Demo = () => (
  <AbsoluteFill style={{ background: C.bg, fontFamily: SANS }}>
    <Backdrop />
    <Audio src={staticFile('score.wav')} />
    {SCENES.map(([from, dur, S], i) => (
      <Sequence key={i} from={from} durationInFrames={dur}>
        <Fade dur={dur} inF={SCENES[i][3]} outF={SCENES[i][4]} zoomOut={1}><S /></Fade>
      </Sequence>
    ))}
  </AbsoluteFill>
);
