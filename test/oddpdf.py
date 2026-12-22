# A sheet whose problems have no numbers at all, for test/e2e10.mjs
from reportlab.pdfgen import canvas
c=canvas.Canvas('/tmp/pdf/Uebungsblatt_7.pdf',pagesize=(595,842)); c.setFont('Helvetica',11)
for t,y in [('Gegeben sei eine lineare Abbildung mit der Matrix A und dem Vektor b.',760),('Bestimmen Sie den Kern und das Bild.',740),('Ein Fahrzeug bewegt sich mit konstanter Geschwindigkeit auf einer Bahn.',480),('Berechnen Sie die Zeit bis zum Halt.',460)]: c.drawString(60,y,t)
c.save()
