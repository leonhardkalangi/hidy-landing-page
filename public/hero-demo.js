(function(){var g=document.getElementById('dots'),t=document.getElementById('trace'),st=document.getElementById('demo-status'),ti=document.getElementById('demo-title');if(!g)return;
var sample=[0,1,2,7,12,13,18,24],sel=[],prev=true,drag=false,reduce=matchMedia('(prefers-reduced-motion:reduce)').matches;
function pt(i){return(20+(i%5)*40)+','+(20+Math.floor(i/5)*40)}
function draw(ids){t.setAttribute('points',ids.map(pt).join(' '));[].forEach.call(g.children,function(b,i){b.classList.toggle('on',ids.indexOf(i)>-1)})}
function reset(){prev=false;sel=[];draw([]);ti.textContent='Draw your pattern';st.textContent='Connect at least 6 sample dots.'}
function add(i){if(prev||sel.length>=6)reset();if(sel.indexOf(i)<0){sel.push(i);draw(sel);if(sel.length>=6){ti.textContent='Demo complete';st.textContent='A sample vault would open. Nothing is stored.'}else st.textContent=sel.length+' of 6 dots connected.'}}
for(var i=0;i<25;i++){(function(i){var b=document.createElement('button');b.type='button';b.className='pdot';b.setAttribute('aria-label','Row '+(Math.floor(i/5)+1)+', column '+(i%5+1));b.addEventListener('click',function(e){if(e.detail===0)add(i)});g.appendChild(b)})(i)}
draw(reduce?[]:sample);if(reduce)prev=false;
g.addEventListener('pointerdown',function(e){var b=e.target.closest('.pdot');if(!b)return;drag=true;add([].indexOf.call(g.children,b));try{g.setPointerCapture(e.pointerId)}catch(_){}});
g.addEventListener('pointermove',function(e){if(!drag||sel.length>=6)return;var el=document.elementFromPoint(e.clientX,e.clientY),b=el&&el.closest&&el.closest('.pdot');if(b&&g.contains(b))add([].indexOf.call(g.children,b))});
function stop(){drag=false}g.addEventListener('pointerup',stop);g.addEventListener('pointercancel',stop);
document.getElementById('demo-reset').addEventListener('click',reset);})();
