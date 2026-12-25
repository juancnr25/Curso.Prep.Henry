import subprocess as S, json, time, sys, urllib.request, re, os, base64
import websocket
OUT='salida'; os.makedirs(OUT,exist_ok=True); res=[]; N=[0]
def sh(c,t=60):
    try: return S.run(c,shell=True,capture_output=True,text=True,timeout=t).stdout
    except S.TimeoutExpired: return 'TIMEOUT'
adb=lambda c,t=60: sh('adb '+c,t)
def ok(n,c,x=''): res.append(bool(c)); print(('OK  ' if c else 'MAL ')+n,'' if c else str(x)[:900],flush=True)
def shot(n): sh(f'adb exec-out screencap -p > {OUT}/{n}.png')
class Page:
    def __init__(s):
        for _ in range(40):
            pid=adb('shell pidof com.jc.david').strip()
            if pid:
                adb('forward --remove-all'); adb(f'forward tcp:9222 localabstract:webview_devtools_remote_{pid.split()[0]}')
                try:
                    t=[x for x in json.load(urllib.request.urlopen('http://127.0.0.1:9222/json',timeout=5)) if x['url'].startswith('https://localhost')]
                    if t: s.ws=websocket.create_connection(t[0]['webSocketDebuggerUrl'],timeout=60,suppress_origin=True); return
                except Exception as e: err=e
            time.sleep(2)
        shot('9_sin_webview'); print(adb('shell pidof com.jc.david'), adb('shell dumpsys activity activities | grep -i resumed')); print(chr(10).join(x for x in adb('logcat -d').splitlines() if 'AndroidRuntime' in x or 'com.jc.david' in x)[-4000:]); raise SystemExit('sin WebView')
    def ev(s,js):
        N[0]+=1; i=N[0]; s.ws.send(json.dumps({'id':i,'method':'Runtime.evaluate','params':{'expression':js,'awaitPromise':True,'returnByValue':True,'userGesture':True}}))
        while True:
            m=json.loads(s.ws.recv())
            if m.get('id')==i:
                r=m['result']
                if 'exceptionDetails' in r: return 'EXC '+json.dumps(r['exceptionDetails'])[:500]
                return r['result'].get('value')
def start(extra='-n com.jc.david/.MainActivity'): return adb('shell am start -W '+extra)
adb('logcat -c'); adb('shell settings put global hide_error_dialogs 1'); adb('shell settings put secure anr_show_background 0')
print(adb('install -r v7.apk',240)); start(); time.sleep(9); p=Page()
print('viejo:',p.ev("document.querySelector('#verLbl').textContent"))
p.ev("(async()=>{ keys.gemini='clave-prueba'; saveSettings(); messages.push({role:'user',content:'hola'},{role:'assistant',content:'Chat antiguo con $E=mc^2$'}); await persist(); await new Promise(r=>setTimeout(r,600)); return 1})()")
adb('shell am force-stop com.jc.david'); print(adb('install -r nuevo.apk',240))
v=adb('shell dumpsys package com.jc.david'); ok('se instala encima',"versionName=3.4.0" in v,re.findall('versionName=.*',v))
adb('shell pm grant com.jc.david android.permission.POST_NOTIFICATIONS'); start(); time.sleep(9); p=Page(); shot('1_inicio')
ok('versión 3.4.0 en pantalla',p.ev("document.querySelector('#verLbl').textContent")=='3.4.0',p.ev("document.querySelector('#verLbl').textContent"))
ok('conserva chats y claves',p.ev("(async()=>keys.gemini+(await Convs.index()).length)()")=='clave-prueba1',p.ev("(async()=>keys.gemini+(await Convs.index()).length)()"))
ok('plugins presentes',p.ev("[!!CP('DavidNative'),!!CP('LocalNotifications'),!!CP('Share'),!!CP('Filesystem')].join()")=='true,true,true,true',p.ev("Object.keys(Capacitor.Plugins).join()"))
# compartir PDF
adb('push manual.pdf /sdcard/Download/manual.pdf'); adb('shell content call --uri content://media --method scan_volume --arg external_primary'); time.sleep(3)
q=adb('shell content query --uri content://media/external/file --projection _id:_display_name'); m=re.search(r'_id=(\d+), _display_name=manual\.pdf',q); print('id',m and m.group(1))
u='content://media/external/file/'+m.group(1); print(start(f'-a android.intent.action.SEND -d {u} -t application/pdf --eu android.intent.extra.STREAM {u} --grant-read-uri-permission -n com.jc.david/.MainActivity')); time.sleep(6); shot('2_compartir_pdf')
0 and print('aviso en pantalla:',p.ev("document.querySelector('#toast').textContent"))
t=p.ev("document.querySelector('#attachTxt').textContent+'|'+(pendingDoc?pendingDoc.text.slice(0,400):'')"); ok('recibe un PDF y lee su texto','manual.pdf' in str(t) and 'izaje' in str(t),t)
p.ev("document.querySelector('#attachLib').click()"); time.sleep(4); ok('lo guarda en la biblioteca',p.ev("LIB.list.length")==1)
ok('busca sin internet',p.ev("(async()=>{openLib();document.querySelector('#libQ').value='velocidad del viento';await renderLib();return document.querySelector('.lib-hit').textContent})()").find('32 km/h')>0); time.sleep(1); shot('3_biblioteca')
p.ev("document.querySelector('.lib-hit').click()"); time.sleep(4); ok('abre la página con resaltado',p.ev("document.querySelectorAll('.pg-hl').length")>0); shot('4_pagina')
print('antes de Atrás:',adb('shell dumpsys window | grep -i mCurrentFocus').strip()); adb('shell input keyevent 4'); time.sleep(2); ok('Atrás cierra el visor',p.ev("document.querySelector('#pageView').hidden")==True); adb('shell input keyevent 4'); time.sleep(1)
# arranque en frío con archivo compartido
adb('shell am force-stop com.jc.david'); time.sleep(6); print(start(f'-a android.intent.action.SEND -d {u} -t application/pdf --eu android.intent.extra.STREAM {u} --grant-read-uri-permission -n com.jc.david/.MainActivity')); time.sleep(11); p=Page(); ok('compartir con la app cerrada','manual.pdf' in str(p.ev("document.querySelector('#attachTxt').textContent")),p.ev("document.querySelector('#attachTxt').textContent")); ok('conserva la biblioteca',p.ev("LIB.list.length")==1); p.ev("clearAttach()")
start("-a android.intent.action.SEND -t text/plain --es android.intent.extra.TEXT 'explica_esto' -n com.jc.david/.MainActivity"); time.sleep(3); ok('recibe texto',p.ev("input.value")=='explica_esto',p.ev("input.value")); p.ev("input.value=''")
# accesos directos
s=adb('shell dumpsys shortcut'); ok('accesos directos registrados',all(x in s for x in ['id=hablar','id=repasar','id=biblioteca']),s[-600:])
start('-a android.intent.action.VIEW -d david://biblioteca -n com.jc.david/.MainActivity'); time.sleep(2); ok('acceso a la biblioteca',p.ev("document.querySelector('#libSheet').classList.contains('open')")==True); p.ev("closeAll()")
# avisos
r=p.ev("(async()=>{settings.remind=true; saveSettings(); await planReminders(); return JSON.stringify((await CP('LocalNotifications').getPending()).notifications.map(n=>[n.id,n.title,n.schedule&&n.schedule.at]))})()"); ok('programa 7 avisos',str(r).count('[10')==7,r); print(r)
p.ev("document.querySelector('#remTest').click()"); adb('shell input keyevent 3'); time.sleep(25); n=adb('shell dumpsys notification --noredact'); ok('llega el aviso','te llegarán los avisos' in n,n[:300]); adb('shell cmd statusbar expand-notifications'); time.sleep(2); shot('5_aviso'); adb('shell cmd statusbar collapse'); time.sleep(1)
# impresión
start(); time.sleep(3); p=Page()
p.ev(r"""(async()=>{ settings.theme='neon'; applyTheme(); messages=[{role:'user',content:'Ciclo del agua'},{role:'assistant',content:'## Ciclo\n\n$$E=mc^2$$\n\n```mermaid\nflowchart LR\nA["Sol"] --> B["Agua"]\n```\n\n| a | b |\n|---|---|\n| 1 | 2 |'}]; renderThread(); await new Promise(r=>setTimeout(r,4000)); exportPDF(); return 1})()"""); time.sleep(12); a=adb('shell dumpsys activity activities'); shot('6_imprimir'); ok('abre «Guardar como PDF»','printspooler' in ' '.join(re.findall('ResumedActivity.*',a)),re.findall('ResumedActivity.*',a))
adb('shell input keyevent 4'); time.sleep(4); ok('al volver restaura el tema',p.ev("document.documentElement.dataset.theme")=='neon',p.ev("document.documentElement.dataset.theme")); shot('7_vuelta')
l=adb('logcat -d'); ok('sin cierres inesperados','FATAL EXCEPTION' not in l,l[l.find('FATAL EXCEPTION'):][:1500]); e=[x for x in l.splitlines() if 'Capacitor/Console' in x and ' E ' in x]; print('errores de consola:',e[:8])
print(sum(res),'/',len(res))
