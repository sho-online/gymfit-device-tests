import io

p = '/tmp/ghrepo/scripts/run.mjs'
s = io.open(p, encoding='utf-8').read()
s = s.replace("const USE_ADB = !!args.adb;",
              "const USE_ADB = !!args.adb;\nconst PIN = process.env.GYM_PIN || '1234';")
s = s.replace("const pin=document.querySelector('#lgPin'); pin.value='1234';",
              "const pin=document.querySelector('#lgPin'); pin.value=PINV;")
s = s.replace("      const btn=[...document.querySelectorAll('.lg-u')]",
              "      const PINV=" + chr(39) + "${PIN}" + chr(39) + ";\n      const btn=[...document.querySelectorAll('.lg-u')]")
io.open(p, 'w', encoding='utf-8').write(s)

w = '/tmp/ghrepo/.github/workflows/android.yml'
t = io.open(w, encoding='utf-8').read()
t = t.replace("target: google_apis_playstore", "target: google_apis")
io.open(w, 'w', encoding='utf-8').write(t)
print('patched')
