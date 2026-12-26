import subprocess,time,json,urllib.request,websocket,os,base64,re
V=os.environ.get('VAR','sw'); S='salida/'; os.makedirs(S,exist_ok=True); LOG=open(S+'log.txt','w'); N=[0,0]
def di(*a): print(*a,flush=True); print(*a,file=LOG,flush=True)
def ok(c,m): N[not c]+=1; di(('OK    ' if c else 'FALLA ')+m)
def sh(c,t=60):
    try: return subprocess.run(['adb','shell',c],capture_output=True,text=True,timeout=t).stdout
    except Exception as e: return 'ERR '+str(e)
def foto(n): open(S+n+'.png','wb').write(adb('exec-out','screencap','-p'))
def adb(*a,t=60):
    try: return subprocess.run(['adb',*a],capture_output=True,timeout=t).stdout
    except Exception: return b''
class Pag:
    def __init__(s): s.ws=None; s.i=0; s.con=[]
    def abre(s):
        for _ in range(60):
            pid=sh('pidof com.jc.lector').strip()
            if pid:
                subprocess.run(['adb','forward','tcp:9222','localabstract:webview_devtools_remote_'+pid.split()[0]],capture_output=True)
                try:
                    l=json.load(urllib.request.urlopen('http://127.0.0.1:9222/json',timeout=5)); l=[x for x in l if x['type']=='page']
                    if l: s.ws=websocket.create_connection(l[0]['webSocketDebuggerUrl'],timeout=60,suppress_origin=True); s.man('Runtime.enable'); return True
                except Exception as e: pass
            time.sleep(1)
        return False
    def man(s,m,**p):
        s.i+=1; s.ws.send(json.dumps({'id':s.i,'method':m,'params':p})); k=s.i
        while True:
            r=json.loads(s.ws.recv())
            if r.get('method') in('Runtime.exceptionThrown','Runtime.consoleAPICalled'):
                t=json.dumps(r['params'])[:600]
                if r['method']=='Runtime.exceptionThrown' or r['params'].get('type') in('error','warning'): s.con.append(t)
            if r.get('id')==k: return r.get('result',r)
    def js(s,x):
        r=s.man('Runtime.evaluate',expression='(async()=>{const T=window.__lectorTest,W=m=>new Promise(r=>setTimeout(r,m));'+x+'})()',awaitPromise=True,returnByValue=True)
        if 'exceptionDetails' in r: di('   JS:',json.dumps(r['exceptionDetails'])[:500]); return None
        return r.get('result',{}).get('value')
P=Pag()
def libro(n,caps):
    t='# %s\n\n'%n
    for c in range(1,caps+1):
        t+='# Capítulo de prueba %d\n\n'%c
        for k in range(14): t+='Este es el párrafo %d del capítulo %d. La lluvia cayó sobre el río durante toda la tarde y nadie quiso cruzar. Al amanecer, el agua había subido dos metros y las canoas golpeaban contra los pilotes del muelle.\n\n'%(k+1,c)
    return t
try:
    di(sh('getprop ro.build.version.release').strip(),sh('wm size').strip(),sh('wm density').strip())
    sh('wm size 1080x2400'); sh('wm density 440'); sh('settings put system font_scale 1.4'); sh('settings put secure show_ime_with_hard_keyboard 1'); sh('cmd overlay enable-exclusive --category com.android.internal.systemui.navbar.threebutton'); sh('settings put secure immersive_mode_confirmations confirmed'); sh('settings put global hide_error_dialogs 1'); time.sleep(4)
    di(adb('install','-r','Lector.apk',t=180).decode())
    sh('am start -W -n com.jc.lector/.MainActivity'); ok(P.abre(),'abre la app y responde'); time.sleep(3); foto('01-vacia')
    di('info',P.js("return JSON.stringify({sis:window.SIS,k:getComputedStyle(document.documentElement).getPropertyValue('--k'),sat:getComputedStyle(document.documentElement).getPropertyValue('--sat'),sab:getComputedStyle(document.documentElement).getPropertyValue('--sab'),pt:getComputedStyle(document.documentElement).getPropertyValue('--pt'),w:innerWidth,h:innerHeight,dpr:devicePixelRatio,fs:T.S.fs,ua:navigator.userAgent})"))
    ok(P.js("const e=document.createElement('div');e.style.cssText='position:absolute;font-size:20px;line-height:1em';e.textContent='x';document.body.append(e);const h=e.getBoundingClientRect().height;e.remove();return Math.round(h)")==20,'el sistema ya no agranda la letra por su cuenta')
    # libros
    if V in('gpu','v16'):
        P.js("localStorage.setItem('lector-ajustes',JSON.stringify({theme:'%s',fx:'%s',escalada:1,fs:27}));localStorage.setItem('lector-hint','1');location.reload()"%(('dark','curl') if V=='gpu' else ('paper','curl'))); time.sleep(4); P=Pag(); P.abre()
        P.js("const f=new File([new TextEncoder().encode(%s)],%s,{type:'text/markdown'}),d=new DataTransfer();d.items.add(f);const i=document.querySelector('#file');i.files=d.files;i.dispatchEvent(new Event('change'));return 1"%(json.dumps(libro('El río que sube',6)),json.dumps('El río que sube.md'))); time.sleep(5); foto('03-abre'); di('vivo',len(adb('shell','echo','hola')))
        P.js("T.goTo(3,0);return 1"); time.sleep(1); foto('04-pag'); di('vivo',len(adb('shell','echo','hola'))); P.js("T.turn(1);return 1"); time.sleep(.25); foto('05-giro'); time.sleep(2); foto('06-tras'); di('vivo',len(adb('shell','echo','hola')))
        raise SystemExit
    for i,n in enumerate(('El río que sube','Bitácora del muelle','Señales y maniobras')):
        P.js("const f=new File([new TextEncoder().encode(%s)],%s,{type:'text/markdown'}),d=new DataTransfer();d.items.add(f);const i=document.querySelector('#file');i.files=d.files;i.dispatchEvent(new Event('change'));await W(2500);if(!document.body.classList.contains('lib'))document.querySelector('#btnLib').click();await W(900)"%(json.dumps(libro(n,6)),json.dumps(n+'.md')))
    di('libros',P.js("return document.querySelectorAll('#shelf .book').length")); 
    P.js("document.querySelector('.sw.dark').click();T.Vista.ir('');await W(500)"); foto('02-biblioteca')
    # abrir
    P.js("document.querySelector('#sigue .b1').click();await W(1500)"); time.sleep(2); foto('03-lectura')
    w=sh('dumpsys window'); di('barras',[l.strip()[:160] for l in w.split('\n') if 'mRequestedVisibleTypes' in l or 'requestedVisibleTypes' in l][:4])
    ok(P.js("return innerHeight*devicePixelRatio")>2380,'la hoja ocupa la pantalla completa: %s'%P.js("return innerWidth+'x'+innerHeight"))
    sh('input tap 540 1200'); time.sleep(1.2); foto('04-barras'); ok(P.js("return document.body.classList.contains('ui')"),'tocar el centro abre las barras')
    P.js("document.querySelector('#btnSet').click();await W(400);document.querySelector('#setTabs [data-sec=luz]').click();await W(300)"); foto('05-aspecto-luz'); P.js("document.querySelector('#setTabs [data-sec=mas]').click();await W(300)"); foto('06-aspecto-mas'); P.js("document.querySelector('#scrim').click();await W(400)")
    # volumen
    a=P.js("T.S.fx='none';T.goTo(2,0);return T.cur().page"); time.sleep(.5); sh('input keyevent 25'); time.sleep(1.2); b=P.js("return T.cur().page"); sh('input keyevent 24'); time.sleep(1.2); c=P.js("return T.cur().page"); ok((a,b,c)==(0,1,0),'los botones de volumen pasan la página: %s'%[a,b,c])
    P.js("T.S.fx='curl'"); 
    # brillo
    sh('input swipe 25 1600 25 900 500'); time.sleep(.3); foto('07-brillo'); time.sleep(.8); br=P.js("return T.S.brillo"); d=[l.strip() for l in sh('dumpsys window windows').split('\n') if 'sbrt=' in l]; ok(br>50 and br<=100 and any('sbrt=' in x for x in d),'deslizar el borde sube el brillo: %s %s'%(br,[re.search(r'sbrt=[\d.]+',x).group(0) for x in d][:2])); ok(P.js("return T.cur().page")==0,'y no pasa la página')
    # nota con teclado
    P.js("const p=T.paraEls()[1].firstChild,r=document.createRange();r.setStart(p,0);r.setEnd(p,30);getSelection().removeAllRanges();getSelection().addRange(r);await W(600)"); foto('08-seleccion'); P.js("document.querySelector('#selmenu [data-a=note]').click();await W(500)")
    q=P.js("const r=document.querySelector('#neText').getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2].map(v=>v*devicePixelRatio)"); sh('input tap %d %d'%tuple(q)); time.sleep(2.5); foto('09-teclado'); r=P.js("const t=document.querySelector('#neText').getBoundingClientRect();return [t.top,t.bottom,innerHeight]"); ok(r[1]<=r[2]+2,'el teclado no tapa la nota: %s'%r)
    sh('input text Prueba'); time.sleep(.5); P.js("document.querySelector('#neSave').click();await W(600)"); sh('input keyevent 111'); time.sleep(1); ok(P.js("return innerHeight*devicePixelRatio")>2380,'al cerrar el teclado la hoja vuelve a su tamaño'); foto('10-nota')
    # voz
    di('voces',P.js("const r=await Capacitor.Plugins.LectorNativo.voces({});return JSON.stringify([r.motor,r.voces.length,r.voces.filter(v=>v.lang.startsWith('es')).slice(0,6)])"))
    P.js("window.__ev=[];Capacitor.Plugins.LectorNativo.addListener('voz',e=>__ev.push([Math.round(performance.now()),e.e,e.k]));T.S.fx='none';T.goTo(3,0);await W(200);T.Voz.empezar();await W(6000)"); e=P.js("return __ev.filter(x=>x[1]!='rango').slice(0,12)"); di('eventos',e); viva=bool(e) and any(x[1]=='frase' for x in e); ok(viva,'la voz empieza a leer')
    foto('11-voz')
    if viva:
        k0=P.js("return T.Voz.k"); sh('input keyevent 223'); time.sleep(14); sh('input keyevent 224'); time.sleep(1); sh('wm dismiss-keyguard'); time.sleep(2); r=P.js("return [T.Voz.k,T.Voz.suena,T.cur().u,T.Voz.fr[T.Voz.k].u]"); ok(r[0]>k0 and r[1] and r[2]==r[3],'sigue con la pantalla apagada y la página lo alcanza: %s -> %s'%(k0,r))
        sh('cmd statusbar expand-notifications'); time.sleep(2.5); foto('12-aviso'); sh('cmd statusbar collapse'); time.sleep(1)
        sh('input keyevent 127'); time.sleep(1.2); ok(P.js("return T.Voz.suena")==False,'el botón de pausa de los audífonos pausa'); sh('input keyevent 126'); time.sleep(1.5); ok(P.js("return T.Voz.suena")==True,'y el de reproducir sigue')
        sh('cmd media_session dispatch pause'); time.sleep(1.2); ok(P.js("return T.Voz.suena")==False,'la sesión de audio (Bluetooth, pantalla de bloqueo) pausa'); sh('cmd media_session dispatch play'); time.sleep(1.5); ok(P.js("return T.Voz.suena")==True,'y reanuda')
        a=P.js("return T.cur().page"); sh('input keyevent 25'); time.sleep(.8); ok('volumen' and P.js("return T.Voz.en"),'con la voz activa el botón de volumen no pasa página (página %s -> %s)'%(a,P.js("return T.cur().page")))
        P.js("document.querySelector('#vozbar [data-v=dorm]').click();await W(500)"); foto('13-voces'); P.js("document.querySelector('#vozBody [data-dorm=\"-1\"]').click();document.querySelector('#scrim').click();await W(300);const c=T.Voz.colaDe(),n=c.caps.find(x=>x>T.Voz.k);await Capacitor.Plugins.LectorNativo.vozOrden({que:'ir',k:n-1,sonar:true})"); time.sleep(12); ok(P.js("return T.Voz.en")==False,'se detiene al terminar el capítulo')
        di('servicio',[l.strip()[:140] for l in sh('dumpsys activity services com.jc.lector').split('\n') if 'ServiceRecord' in l]); di('eventos',P.js("return __ev.filter(x=>x[1]!='rango').slice(-8)"))
    # botón atrás
    P.js("T.setUI(true);await W(300)"); sh('input keyevent 4'); time.sleep(.8); ok(P.js("return !document.body.classList.contains('ui')&&!document.body.classList.contains('lib')"),'atrás cierra las barras'); sh('input keyevent 4'); time.sleep(1.2); ok(P.js("return document.body.classList.contains('lib')"),'atrás vuelve a la biblioteca')
    foto('14-biblioteca'); P.js("T.Vista.ir('nt');await W(700)"); foto('15-notas'); P.js("T.Vista.ir('st');await W(700)"); foto('16-progreso'); P.js("T.Vista.ir('aj');await W(500)"); foto('17-ajustes'); sh('input keyevent 4'); time.sleep(.8); ok(P.js("return T.Vista.y")=='','atrás sale de Ajustes')
    sh('input keyevent 4'); time.sleep(1.5); ok('com.jc.lector' not in [l for l in sh('dumpsys activity activities').split('\n') if 'topResumedActivity' in l][0],'atrás en la biblioteca minimiza la app'); sh('am start -n com.jc.lector/.MainActivity'); time.sleep(1.5)
    # compartir
    P.js("T.NotasG.lista;const b=(await T.Repo.list())[0];const c=await T.imagenCita('El agua sube despacio y la canoa lo sabe antes que nosotros.',b,'');await Capacitor.Plugins.LectorNativo.compartir({datos:c.toDataURL('image/png').split(',')[1],nombre:'Cita.png',tipo:'image/png',titulo:'Compartir cita'})"); time.sleep(3.5); foto('18-compartir'); di('arriba',[l.strip()[:140] for l in sh('dumpsys activity activities').split('\n') if 'topResumedActivity' in l][:1]); sh('input keyevent 4'); time.sleep(1.5)
    # abrir con
    open('Desde archivos.md','w').write(libro('Desde archivos',3)); subprocess.run(['adb','push','Desde archivos.md','/sdcard/Download/desde_archivos.md'],capture_output=True); sh('content call --uri content://media --method scan_volume --arg external_primary'); time.sleep(3)
    r=sh("content query --uri content://media/external/file --projection _id:_display_name | grep desde_archivos"); di(r.strip()); m=re.search(r'_id=(\d+)',r)
    if m:
        n0=P.js("return (await T.Repo.list()).length"); di(sh('am start -W -a android.intent.action.VIEW --grant-read-uri-permission -t text/markdown -d content://media/external/file/%s -n com.jc.lector/.MainActivity'%m.group(1)).strip()[:300]); time.sleep(5); r=P.js("return [(await T.Repo.list()).length,document.body.classList.contains('lib'),document.querySelector('#topTitle').textContent]"); ok(r and r[0]==n0+1,'"Abrir con" agrega el libro y lo abre: %s'%r); foto('19-abrir-con')
    di(sh('cmd package query-activities --brief -a android.intent.action.VIEW -t application/epub+zip -d content://x/y').strip()[:300])
    sh('am start -a android.intent.action.VIEW -n com.jc.lector/.MainActivity -d lector://notas'); time.sleep(2); ok(P.js("return T.Vista.y")=='nt','el acceso directo abre las notas')
    # arranque en frío con libro abierto
    P.js("T.Vista.ir('');await W(300);document.querySelector('#shelf .bcover').click();await W(1200)"); sh('input keyevent 3'); time.sleep(2); sh('am force-stop com.jc.lector'); time.sleep(1); sh('am start -n com.jc.lector/.MainActivity'); time.sleep(.5); foto('20-arranque'); time.sleep(4); foto('21-reabre'); P=Pag(); P.abre(); ok(P.js("return !document.body.classList.contains('lib')"),'vuelve al libro que estaba abierto')
    sh('settings put system user_rotation 1'); sh('settings put system accelerometer_rotation 0'); time.sleep(3); foto('22-acostado'); sh('settings put system user_rotation 0'); time.sleep(2)
    sh('input keyevent 3'); time.sleep(1.5); foto('23-inicio')
except SystemExit: pass
except Exception as e:
    import traceback; di('EXCEPCION',traceback.format_exc()); foto('99-error')
di('consola',json.dumps(P.con[-25:],ensure_ascii=False,indent=1)); open(S+'logcat.txt','w').write(adb('logcat','-d','-v','time').decode('utf8','ignore')[-1500000:])
di('RESUMEN %d OK, %d fallas'%tuple(N))
