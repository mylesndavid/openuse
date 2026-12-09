const which = new URLSearchParams(location.search).get('which');
  const names = { accessibility: 'Accessibility', screen: 'Screen Recording', appManagement: 'App Management' };
  document.getElementById('t').textContent = `Drag into ${names[which] || 'the list'}`;
  if (which === 'appManagement') document.getElementById('done').style.display = 'inline-block';
  document.getElementById('icon').addEventListener('dragstart', (e) => { e.preventDefault(); window.ou.dragApp(); });
  document.getElementById('x').onclick = () => window.ou.closeDragHelper();
  document.getElementById('done').onclick = () => window.ou.permissions('appManagement:done');
