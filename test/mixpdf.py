# A sheet with four numbered problems and its solution, for test/e2e12.mjs
from reportlab.pdfgen import canvas
P=[('Decide whether these functions are convex on their whole domain and','explain which composition rules of convexity were used here.'),('Gradient descent starts with a large learning rate. Calculate three','iterations by hand and sketch the resulting trajectory carefully.'),('Compare momentum with adaptive moment estimation regarding memory','requirements, computational effort and typical hyperparameters.'),('A decision tree separates animals using Gini impurity. Determine','the best first question and draw both resulting branches.')]
S=['Sums of convex functions remain convex, therefore every composition stays convex.','The iterations overshoot because the learning rate exceeds twice the inverse curvature.','Adaptive estimation stores two additional vectors whereas momentum stores only one.','Splitting by feathers yields the lowest impurity among every available question.']
for name,sol in (('Exercise 9.pdf',0),('Exercise 9 Solution.pdf',1)):
    c=canvas.Canvas('/tmp/pdf/'+name,pagesize=(595,842))
    for i,(a,b) in enumerate(P):
        y=740-(i%2)*330; c.setFont('Helvetica-Bold',13); c.drawString(60,y,f'Problem {i+1}: '+['Convexity','Descent','Optimisers','Trees'][i]); c.setFont('Helvetica',11); c.drawString(60,y-25,a); c.drawString(60,y-42,b)
        if sol: c.drawString(60,y-75,S[i])
        if i%2: c.showPage()
    c.save()
