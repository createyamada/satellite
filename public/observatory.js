// Shared UTC clock. Each response carries one consistent dynamical snapshot.
const $ = id => document.getElementById(id);
const start = Date.UTC(2000,0,1), end = Date.UTC(2100,0,1)-1;
const jst = ms => new Date(ms+9*3600000).toISOString().slice(0,19);
export function observatory(apply, resetTrails) {
  let instant = Date.now(), live = true, paused = false, factor = 1;
  let version = 0, busy = false, due = 0, last = performance.now();
  let site = Object.fromEntries(new FormData($('site')));
  $('date').value = jst(instant);
  $('date').min = jst(start);
  $('date').max = jst(end);
  function invalidate() {
    version++;
    due = 0;
  }
  function speed() {
    factor = [1,10,60,300,900,3600,86400,604800,2592000][+$('speed').value];
    $('speed-value').textContent = factor+' 倍';
  }
  function setTime(ms, realtime) {
    live = realtime;
    paused = !live;
    instant = ms;
    $('pause').textContent = paused ? '再生' : '一時停止';
    $('date').value = jst(ms);
    $('speed').value = 0;
    speed();
    resetTrails();
    invalidate();
  }
  $('jump').onsubmit = e => {
    e.preventDefault();
    setTime(Date.parse($('date').value+'+09:00'),false);
  };
  $('live').onclick = () => setTime(Date.now(),true);
  $('pause').onclick = () => {
    paused = !paused;
    live = false;
    $('pause').textContent = paused ? '再生' : '一時停止';
    invalidate();
  };
  $('speed').oninput = () => {live=false; speed(); invalidate();};
  $('track').onchange = $('solver').onchange = invalidate;
  $('site').onsubmit = e => {
    e.preventDefault();
    site = Object.fromEntries(new FormData(e.target));
    invalidate();
  };
  async function sample() {
    const request = version;
    busy = true;
    const query = new URLSearchParams({...site,live,ms:Math.round(instant),
      target:$('track').value || '40298',numeric:$('solver').value});
    try {
      const response = await fetch('/api/state?'+query,{cache:'no-store',signal:AbortSignal.timeout(15000)});
      if (!response.ok) throw Error('HTTP '+response.status);
      const data = await response.json();
      if (version !== request) return;
      apply(data,site);
      $('utc').textContent = (paused?'停止':live?'現在':'再生')+' · JST '+jst(data.ms).replace('T',' ');
      $('clocks').textContent = [
        'UTC '+new Date(data.ms).toISOString().slice(0,19).replace('T',' '),
        'UT1 '+data.ut1,
        'TT　 '+data.tt,
        'UT1−UTC '+data.dut1.toFixed(4)+' 秒'
      ].join('\n');
      $('health').textContent = data.eop?'':'地球姿勢表の範囲外（終端 '+data.eopEnd+'）。UT1と極運動は近似です。';
      due = performance.now() + (paused?30000:live?500:factor>10?150:250);
    } catch(error) {
      console.error(error);
      $('health').textContent = '計算更新停止。APIに再接続中（'+error.message+'）';
      due = performance.now()+3000;
    } finally {
      busy = false;
    }
  }
  function tick(now) {
    if (live) instant = Date.now();
    else if (!paused && !document.hidden) instant += Math.max(0,now-last)*factor;
    last=now;
    if (instant>end) setTime(end,false);
    if (!busy && now>=due && !document.hidden) sample();
  }
  document.addEventListener('visibilitychange',()=>{last=performance.now(); invalidate();});
  speed();
  return {sample,tick};
}
