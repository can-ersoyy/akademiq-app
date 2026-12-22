# Makes a small exam and its solution for test/e2e7.mjs
from reportlab.pdfgen import canvas
qs=[('Bayes rule',6),('Kernels',10),('Backpropagation',14)]
def make(path,sol):
    c=canvas.Canvas(path,pagesize=(595,842)); c.setFont('Helvetica-Bold',18); c.drawString(60,770,'Klausur SS25 Machine Learning'+(' Loesung' if sol else '')); c.setFont('Helvetica',11); c.drawString(60,740,'Bearbeitungszeit: 45 Minuten. Erlaubte Hilfsmittel: keine.')
    for i,(t,p) in enumerate(qs):
        if i: c.showPage()
        y=690 if i==0 else 780-45*i
        c.setFont('Helvetica-Bold',13); c.drawString(60,y,f'Aufgabe {i+1}: {t} ({p} Punkte)'); c.setFont('Helvetica',11)
        for k,l in enumerate(['a) Leiten Sie das Ergebnis Schritt fuer Schritt her und begruenden Sie es.','b) Berechnen Sie den Wert fuer das folgende Beispiel mit x = 2 und y = 3.']): c.drawString(60,y-28-22*k,l)
        if sol: c.drawString(60,y-100,f'Loesung: das Ergebnis ist {i+7}.')
    c.save()
make('/tmp/pdf/Klausur_SS25.pdf',False); make('/tmp/pdf/Klausur_SS25_Loesung.pdf',True)
import zipfile
with zipfile.ZipFile('/tmp/pdf/kurs.zip','w') as z:
    for n in ['Klausur_SS25.pdf','Klausur_SS25_Loesung.pdf']: z.write('/tmp/pdf/'+n,'Klausuren/'+n)
