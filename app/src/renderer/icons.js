// Stroke icons (24px grid, 1.6 stroke) + device artwork.
window.I = (() => {
  const s = (d, size = 16) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
  const paths = {
    computer: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
    mini: '<rect x="3" y="8" width="18" height="8" rx="2.5"/><path d="M7 12h.01"/>',
    laptop: '<rect x="5" y="5" width="14" height="10" rx="1.5"/><path d="M2.5 19h19l-1.5-4h-16z"/>',
    key: '<circle cx="8" cy="15" r="4"/><path d="M10.8 12.2 20 3M16 7l3 3M14 9l2 2"/>',
    activity: '<path d="M3 12h4l3-8 4 16 3-8h4"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    pointer: '<path d="M5 3l13 7-6 1.6L9.5 18z"/>',
    cursorClick: '<path d="M9 9l11 4-5 2-2 5z"/><path d="M5 3l1.5 2.5M3 7.5l2.8.6M9.5 2.5 9 5.4"/>',
    keyboard: '<rect x="2.5" y="6" width="19" height="12" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10"/>',
    type: '<path d="M4 7V5h16v2M9 19h6M12 5v14"/>',
    scroll: '<rect x="7" y="3" width="10" height="18" rx="5"/><path d="M12 7v3"/>',
    eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    camera: '<path d="M4 8h3l2-2.5h6L17 8h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z"/><circle cx="12" cy="13" r="3.5"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z"/>',
    app: '<rect x="4" y="4" width="16" height="16" rx="4"/><path d="M9 12h6M12 9v6"/>',
    windows: '<rect x="3" y="5" width="13" height="10" rx="1.5"/><path d="M8 19h11a2 2 0 0 0 2-2V9"/>',
    drag: '<path d="M5 9l-3 3 3 3M9 5l3-3 3 3M15 19l-3 3-3-3M19 9l3 3-3 3M2 12h20M12 2v20"/>',
    shield: '<path d="M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6z"/><path d="M9 12l2 2 4-4"/>',
    lock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
    check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
    x: '<path d="M6 6l12 12M18 6 6 18"/>',
    copy: '<rect x="8" y="8" width="12" height="12" rx="2.5"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
    server: '<rect x="3" y="4" width="18" height="7" rx="2"/><rect x="3" y="13" width="18" height="7" rx="2"/><path d="M7 7.5h.01M7 16.5h.01"/>',
    cloud: '<path d="M7 18a4.5 4.5 0 0 1-.6-9A6 6 0 0 1 18 9.5a4 4 0 0 1-.5 8.5z"/>',
    bolt: '<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>',
    sidebar: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M9 4v16"/>',
    chevron: '<path d="M6 9l6 6 6-6"/>',
    chevronRight: '<path d="M9 6l6 6-6 6"/>',
    alert: '<path d="M12 3 2 20h20z"/><path d="M12 10v4M12 17h.01"/>',
    power: '<path d="M12 3v9"/><path d="M6.3 6.8a8 8 0 1 0 11.4 0"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
    link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
    sparkle: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6"/>',
    terminal: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M7 9l3 3-3 3M13 15h4"/>',
    back: '<path d="M15 6l-6 6 6 6"/>',
    tabs: '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M3 11h18M8 7V4h8v3"/>',
    edit: '<path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16z"/>',
  };
  const icon = (name, size) => s(paths[name] || paths.app, size);

  const mark = (size = 26) => `<svg class="mark" width="${size}" height="${size}" viewBox="0 0 64 64">
    <defs>
      <linearGradient id="mk-a" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset=".55" stop-color="#cfd6df"/><stop offset="1" stop-color="#8e99a8"/></linearGradient>
      <linearGradient id="mk-b" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#2a2d33"/><stop offset="1" stop-color="#0e0f12"/></linearGradient>
      <radialGradient id="mk-c" cx=".38" cy=".32" r=".7"><stop offset="0" stop-color="#fff"/><stop offset=".4" stop-color="#dfe5ee"/><stop offset="1" stop-color="#7f8b9c"/></radialGradient>
    </defs>
    <rect x="2" y="2" width="60" height="60" rx="16" fill="url(#mk-b)"/>
    <rect x="2.5" y="2.5" width="59" height="59" rx="15.5" fill="none" stroke="rgba(255,255,255,.18)"/>
    <circle cx="32" cy="32" r="17" fill="none" stroke="url(#mk-a)" stroke-width="6"/>
    <circle cx="32" cy="32" r="6.5" fill="url(#mk-c)"/>
  </svg>`;

  // Device artwork, brushed aluminium.
  function device(model = 'Mac', on = false, uid = Math.random().toString(36).slice(2, 7)) {
    const g = `
      <linearGradient id="al-${uid}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fbfcfd"/><stop offset=".5" stop-color="#dde2e8"/><stop offset="1" stop-color="#b7bfca"/></linearGradient>
      <linearGradient id="side-${uid}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#a9b2be"/><stop offset="1" stop-color="#7d8896"/></linearGradient>
      <linearGradient id="scr-${uid}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#20242c"/><stop offset="1" stop-color="#0b0c0f"/></linearGradient>
      <linearGradient id="glare-${uid}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="rgba(255,255,255,.18)"/><stop offset=".45" stop-color="rgba(255,255,255,0)"/></linearGradient>
      <radialGradient id="led-${uid}" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="${on ? '#b8ffd8' : '#e8ecf1'}"/><stop offset="1" stop-color="${on ? '#22a565' : '#9aa3af'}"/></radialGradient>`;
    const led = (x, y) => `<circle cx="${x}" cy="${y}" r="2.6" fill="url(#led-${uid})"/>${on ? `<circle cx="${x}" cy="${y}" r="6" fill="#22a565" opacity=".25"><animate attributeName="opacity" values=".35;.05;.35" dur="2.4s" repeatCount="indefinite"/></circle>` : ''}`;
    if (/mini|studio/i.test(model)) {
      return `<svg width="132" height="96" viewBox="0 0 132 96"><defs>${g}</defs>
        <ellipse cx="66" cy="84" rx="54" ry="6" fill="rgba(20,30,45,.18)"/>
        <rect x="10" y="44" width="112" height="34" rx="12" fill="url(#side-${uid})"/>
        <rect x="10" y="26" width="112" height="46" rx="12" fill="url(#al-${uid})"/>
        <rect x="10.5" y="26.5" width="111" height="45" rx="11.5" fill="none" stroke="rgba(255,255,255,.9)"/>
        <rect x="22" y="72" width="88" height="2" rx="1" fill="rgba(40,50,65,.25)"/>
        ${led(110, 64)}
      </svg>`;
    }
    if (/book/i.test(model)) {
      return `<svg width="132" height="96" viewBox="0 0 132 96"><defs>${g}</defs>
        <ellipse cx="66" cy="88" rx="58" ry="5" fill="rgba(20,30,45,.18)"/>
        <rect x="20" y="8" width="92" height="64" rx="6" fill="url(#al-${uid})"/>
        <rect x="24" y="12" width="84" height="56" rx="3" fill="url(#scr-${uid})"/>
        <rect x="24" y="12" width="84" height="56" rx="3" fill="url(#glare-${uid})"/>
        <path d="M6 74h120l-4 8a4 4 0 0 1-3.6 2.2H13.6A4 4 0 0 1 10 82z" fill="url(#al-${uid})"/>
        <rect x="56" y="74" width="20" height="3" rx="1.5" fill="rgba(40,50,65,.25)"/>
        ${led(66, 40)}
      </svg>`;
    }
    return `<svg width="132" height="96" viewBox="0 0 132 96"><defs>${g}</defs>
      <ellipse cx="66" cy="90" rx="34" ry="4" fill="rgba(20,30,45,.18)"/>
      <path d="M56 66h20l4 20H52z" fill="url(#side-${uid})"/>
      <rect x="40" y="84" width="52" height="5" rx="2.5" fill="url(#al-${uid})"/>
      <rect x="14" y="6" width="104" height="64" rx="7" fill="url(#al-${uid})"/>
      <rect x="18" y="10" width="96" height="52" rx="3" fill="url(#scr-${uid})"/>
      <rect x="18" y="10" width="96" height="52" rx="3" fill="url(#glare-${uid})"/>
      ${led(66, 36)}
    </svg>`;
  }

  return { icon, mark, device };
})();
