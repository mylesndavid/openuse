import React from 'react';
import { AbsoluteFill, Sequence, useCurrentFrame, interpolate, spring, Easing } from 'remotion';
import { loadFont } from '@remotion/google-fonts/Geist';
import { loadFont as loadMono } from '@remotion/google-fonts/GeistMono';
import { P } from './icons.js';

const { fontFamily: SANS } = loadFont('normal', { weights: ['400', '500', '600', '700'] });
const { fontFamily: MONO } = loadMono('normal', { weights: ['400', '500'] });

export const DURATION = 964;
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

const MONOGRAM = { devin: ['D', '#9db0ff', '#121a33'], capy: ['C', '#ffb48a', '#2a1a14'] };
const AgentMark = ({ id, size = 40, radius }) => {
  const r = radius ?? size * 0.26;
  if (MONOGRAM[id]) { const [l, fg, bg] = MONOGRAM[id]; return <div style={{ width: size, height: size, borderRadius: r, background: bg, boxShadow: `inset 0 0 0 1px ${fg}44`, display: 'grid', placeItems: 'center', font: `700 ${size * 0.5}px ${SANS}`, color: fg, flex: 'none' }}>{l}</div>; }
  const col = { claude: '#D97757', openai: '#f4f6fb', cursor: '#f4f6fb', googlegemini: '#8E75B2' }[id];
  return <div style={{ width: size, height: size, borderRadius: r, background: '#1d2029', display: 'grid', placeItems: 'center', flex: 'none' }}><Logo name={id} size={size * 0.56} color={col} /></div>;
};

const Backdrop = () => {
  const f = useCurrentFrame();
  let beam = lerp(f, 0, 60, 0, 1);
  beam *= lerp(f, 802, 808, 1, 0.12, Easing.linear);
  beam = Math.max(beam, lerp(f, 874, 914, 0.12, 1) * (f > 864 ? 1 : 0));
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

const Cursor = ({ x, y, tag, press, user }) => (
  <div style={{ position: 'absolute', left: x, top: y, zIndex: 50, pointerEvents: 'none' }}>
    <svg width="34" height="34" viewBox="0 0 24 24" style={{ transform: `scale(${press ? 0.82 : 1})`, transformOrigin: '3px 3px', filter: 'drop-shadow(0 4px 10px rgba(0,0,0,.45))' }}>
      <path d="M4 2.5l15 9.2-6.6 1.4L9 19.7z" fill={user ? '#fff' : '#0b0d12'} stroke={user ? '#0b0d12' : '#fff'} strokeWidth="1.5" strokeLinejoin="round" />
    </svg>
    {tag && (
      <div style={{ position: 'absolute', left: 26, top: 30, padding: '6px 12px', borderRadius: 9, background: C.acc, color: '#fff', font: `500 19px ${SANS}`, whiteSpace: 'nowrap', boxShadow: '0 8px 24px rgba(61,92,255,.45)' }}>{tag}</div>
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
const Intro = () => (
  <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center' }}>
    <Sequence durationInFrames={48} layout="none"><AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center' }}><Words text="Every agent. Anywhere." start={4} size={140} out={36} /></AbsoluteFill></Sequence>
    <Sequence from={44} layout="none"><AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center' }}><Words text="Can now use your computer." start={0} size={140} accent={['use']} /></AbsoluteFill></Sequence>
  </AbsoluteFill>
);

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
              <div style={{ width: 40, height: 23, borderRadius: 12, background: C.acc, position: 'relative' }}><div style={{ position: 'absolute', right: 3, top: 3, width: 17, height: 17, borderRadius: 9, background: '#fff' }} /></div>Open Use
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
                <div style={{ font: `400 23px/1.5 ${SANS}`, color: C.text, marginBottom: 16 }}>On it. Using <b style={{ color: C.accHi, fontWeight: 600 }}>Open Use</b> on Alex’s MacBook Pro.</div>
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
  const on = f < 16 ? 0 : pop(f, 16);
  const word = sp(f, 24), sub = sp(f, 34);
  return (
    <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center', flexDirection: 'column', gap: 44 }}>
      <div style={{ transform: `scale(${0.8 + 0.2 * sp(f, 0)})`, opacity: sp(f, 0) }}><Switch on={Math.min(1, Math.max(0, on))} w={260} h={142} /></div>
      <div style={{ font: `600 140px/1 ${SANS}`, letterSpacing: '-0.05em', color: C.text, opacity: word, transform: `translateY(${(1 - word) * 30}px)`, filter: `blur(${(1 - word) * 10}px)` }}>Open Use</div>
      <div style={{ font: `500 32px ${MONO}`, letterSpacing: '.04em', color: C.mute, opacity: sub }}>openuse.sh</div>
    </AbsoluteFill>
  );
};

const SCENES = [
  [0, 92, Intro], [90, 122, AppScene], [208, 132, RemoteScene], [336, 140, ChatScene], [472, 214, BrowserScene],
  [682, 94, AgentsScene], [772, 94, KillScene], [864, 100, EndScene],
];

export const Demo = () => (
  <AbsoluteFill style={{ background: C.bg, fontFamily: SANS }}>
    <Backdrop />
    {SCENES.map(([from, dur, S], i) => (
      <Sequence key={i} from={from} durationInFrames={dur}>
        <Fade dur={dur} outF={i === SCENES.length - 1 ? 1 : 10} zoomOut={i === SCENES.length - 1 ? 1 : 1.04}><S /></Fade>
      </Sequence>
    ))}
  </AbsoluteFill>
);
