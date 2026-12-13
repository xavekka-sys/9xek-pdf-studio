"""Makes samples/other-writer.pdf with MuPDF (PyMuPDF) instead of this app's own PDF library:
an older-style file (PDF 1.4 layout with a classic cross-reference table, no object streams).
The signature checks use it to make sure appending a signature works on files from other programs.

    pip install pymupdf
    python tools/make-other-sample.py
"""
import pymupdf

doc = pymupdf.open()
for n in (1, 2):
    page = doc.new_page(width=595, height=842)
    page.insert_text((72, 96), "Supply agreement" if n == 1 else "Schedule 1", fontsize=22, fontname="helv")
    page.insert_textbox(pymupdf.Rect(72, 130, 523, 400),
                        "This file was written by MuPDF. It uses the older cross-reference table, "
                        "which many scanners and office programs still write. Page %d of 2." % n,
                        fontsize=11, fontname="tiro")
    page.draw_rect(pymupdf.Rect(72, 700, 300, 770), color=(0.4, 0.4, 0.4), width=0.8)
    page.insert_text((78, 716), "Signature of the supplier", fontsize=8, fontname="helv")
doc.set_metadata({"title": "Supply agreement", "author": "MuPDF sample"})
doc.save("samples/other-writer.pdf", garbage=0, deflate=True, use_objstms=0)
print("wrote samples/other-writer.pdf")
