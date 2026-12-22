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
def book(path):
    c=canvas.Canvas(path,pagesize=(500,700)); n=[0]
    def page(title=None,lines=(),mark=None,level=0,body=True):
        n[0]+=1
        if mark: c.bookmarkPage(f'p{n[0]}'); c.addOutlineEntry(mark,f'p{n[0]}',level)
        y=620
        if title: c.setFont('Helvetica-Bold',18); c.drawString(50,y,title); y-=40
        c.setFont('Helvetica',10)
        for l in list(lines)+(['Running text about estimation and models, line %d of the page.'%i for i in range(12)] if body else []): c.drawString(50,y,l); y-=22
        c.showPage()
    page('A Small Book of Filters'); page('Preface',mark='Preface')
    page('1 Estimation',mark='1 Estimation'); page('1.1 Means',mark='1.1 Means',level=1); page('1.2 Variance',mark='1.2 Variance',level=1)
    page('Exercises',['1. Compute the mean of 2, 4 and 9.','2. Show that the variance is never negative.','3. Give an unbiased estimator.'],body=False)
    page('2 Filters',mark='2 Filters'); page('2.1 Kalman',mark='2.1 Kalman',level=1)
    for i in range(20): page()
    page('Exercises',['1. Derive the gain.','2. Compute one step of the filter.'],body=False)
    c.save()
book('/tmp/pdf/A_Small_Book.pdf')
c=canvas.Canvas('/tmp/pdf/paper.pdf')
for i,t in enumerate(['A Very Good Filter','1 Introduction','2 Method','3 Results','References']):
    c.setFont('Helvetica-Bold',16); c.drawString(60,760,t); c.setFont('Helvetica',10)
    for k in range(25): c.drawString(60,730-20*k,'We propose a filter that is better than the others in some cases.')
    c.showPage()
c.save()
