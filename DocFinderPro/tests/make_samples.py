"""Generate a sample document tree for testing DocFinder Pro (no external deps).
Usage: python3 tests/make_samples.py <output_dir>"""
import os, sys, time, zipfile

def pdf(path, pages):
    objs = []
    kids = []
    n_pages = len(pages)
    # 1 catalog, 2 pages, 3 font, then (page, content) pairs
    objs.append(b"<< /Type /Catalog /Pages 2 0 R >>")
    objs.append(None)
    objs.append(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>")
    for i, text in enumerate(pages):
        pid = 4 + i * 2; cid = pid + 1
        kids.append(f"{pid} 0 R")
        lines = text.split("\n")
        stream = "BT /F1 12 Tf 50 750 Td 14 TL " + " ".join(f"({l.replace('(', '[').replace(')', ']')}) Tj T*" for l in lines) + " ET"
        objs.append(f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents {cid} 0 R >>".encode())
        objs.append(f"<< /Length {len(stream)} >>\nstream\n{stream}\nendstream".encode())
    objs[1] = f"<< /Type /Pages /Kids [{' '.join(kids)}] /Count {n_pages} >>".encode()
    out = bytearray(b"%PDF-1.4\n"); offs = []
    for i, o in enumerate(objs):
        offs.append(len(out)); out += f"{i+1} 0 obj\n".encode() + o + b"\nendobj\n"
    x = len(out)
    out += f"xref\n0 {len(objs)+1}\n0000000000 65535 f \n".encode()
    for o in offs: out += f"{o:010d} 00000 n \n".encode()
    out += f"trailer\n<< /Size {len(objs)+1} /Root 1 0 R /Info << /Author (Somchai Engineer) /Title (Sample) >> >>\nstartxref\n{x}\n%%EOF\n".encode()
    open(path, "wb").write(out)

CORE = '<?xml version="1.0" encoding="UTF-8"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>{t}</dc:title><dc:creator>{a}</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">2025-11-01T08:00:00Z</dcterms:created></cp:coreProperties>'

def docx(path, paras, title="Doc", author="Napat QA"):
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as z:
        body = "".join(f"<w:p><w:r><w:t>{p}</w:t></w:r></w:p>" for p in paras)
        z.writestr("word/document.xml", f'<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>{body}</w:body></w:document>')
        z.writestr("docProps/core.xml", CORE.format(t=title, a=author))
        z.writestr("[Content_Types].xml", "<Types/>")

def xlsx(path, rows):
    strings = []; idx = {}
    def si(s):
        if s not in idx: idx[s] = len(strings); strings.append(s)
        return idx[s]
    cols = "ABCDEFGH"; rx = ""
    for r, row in enumerate(rows, 1):
        cells = ""
        for c, v in enumerate(row):
            if isinstance(v, (int, float)): cells += f'<c r="{cols[c]}{r}"><v>{v}</v></c>'
            else: cells += f'<c r="{cols[c]}{r}" t="s"><v>{si(v)}</v></c>'
        rx += f'<row r="{r}">{cells}</row>'
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("xl/workbook.xml", '<workbook><sheets><sheet name="Wiring List" sheetId="1"/></sheets></workbook>')
        z.writestr("xl/sharedStrings.xml", "<sst>" + "".join(f"<si><t>{s}</t></si>" for s in strings) + "</sst>")
        z.writestr("xl/worksheets/sheet1.xml", f"<worksheet><sheetData>{rx}</sheetData></worksheet>")
        z.writestr("docProps/core.xml", CORE.format(t="Wiring list", a="Design Team"))

def pptx(path, slides):
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as z:
        for i, s in enumerate(slides, 1):
            z.writestr(f"ppt/slides/slide{i}.xml", "<p:sld xmlns:a='a' xmlns:p='p'>" + "".join(f"<a:t>{t}</a:t>" for t in s) + "</p:sld>")
        z.writestr("docProps/core.xml", CORE.format(t="Project update", a="PM Office"))

def touch(path, days_ago):
    t = time.time() - days_ago * 86400; os.utime(path, (t, t))

def main(root):
    P = lambda *a: os.path.join(root, *a)
    for d in ["Projects/PP0984B/Engineering", "Projects/PP0984B/Design", "Projects/PP0984B/Approved", "Projects/PP0984B/For Review",
              "Projects/PP1020A/Engineering", "Standards", "References/IEC", "QA/Calibration", "HR/Salary", "Manuals"]:
        os.makedirs(P(d), exist_ok=True)
    pdf(P("Projects/PP0984B/Engineering/Control_Wiring_Diagram_v2.0.pdf"), ["Control wiring diagram for LCC-TR and LCC-RCC", "Revision 2.0 initial issue", "Terminal block X1 to X20"]); touch(P("Projects/PP0984B/Engineering/Control_Wiring_Diagram_v2.0.pdf"), 40)
    pdf(P("Projects/PP0984B/Engineering/Control_Wiring_Diagram_v2.1.pdf"), ["Control wiring diagram for LCC-TR and LCC-RCC", "Revision 2.1 updated interlock circuit", "Terminal block X1 to X24"]); touch(P("Projects/PP0984B/Engineering/Control_Wiring_Diagram_v2.1.pdf"), 1)
    xlsx(P("Projects/PP0984B/Design/Control_Wiring_List_2025.xlsx"), [["Tag", "From", "To", "Cable"], ["W-001", "LCC-TR", "MCC-01", "CVV 4x1.5"], ["W-002", "LCC-RCC", "PLC-IO", "CVV 2x1.5"], ["Total", 2, "", ""]]); touch(P("Projects/PP0984B/Design/Control_Wiring_List_2025.xlsx"), 2)
    docx(P("Standards/Control_Wiring_Specification.docx"), ["Control wiring specification version 1.0", "Wire colour: control circuits shall use grey insulation.", "Document No. QA-2001"], title="Control Wiring Specification"); touch(P("Standards/Control_Wiring_Specification.docx"), 2)
    pdf(P("References/IEC/IEC_Control_Wiring_Guide.pdf"), ["IEC guideline for control wiring", "Page two: earthing and shielding requirements"]); touch(P("References/IEC/IEC_Control_Wiring_Guide.pdf"), 3)
    pptx(P("Projects/PP0984B/Project_PP0984B_Presentation.pptx"), [["Project update", "Control wiring status"], ["Next steps", "FAT schedule"]]); touch(P("Projects/PP0984B/Project_PP0984B_Presentation.pptx"), 4)
    pdf(P("Projects/PP0984B/Approved/EL-1001_Panel_Layout_Rev_B.pdf"), ["Panel layout EL-1001 Rev B approved for construction"]); touch(P("Projects/PP0984B/Approved/EL-1001_Panel_Layout_Rev_B.pdf"), 20)
    pdf(P("Projects/PP0984B/For Review/EL-1001_Panel_Layout_Rev_C.pdf"), ["Panel layout EL-1001 Rev C for review - adds spare breaker"]); touch(P("Projects/PP0984B/For Review/EL-1001_Panel_Layout_Rev_C.pdf"), 5)
    pdf(P("Projects/PP1020A/Engineering/Single_Line_Diagram_R01.pdf"), ["Single line diagram 22kV switchgear PP1020A"]); touch(P("Projects/PP1020A/Engineering/Single_Line_Diagram_R01.pdf"), 10)
    open(P("QA/Calibration/Calibration_Record_2024.txt"), "w").write("Calibration record for pressure gauge PG-101\nCalibrated 2024-01-10\n"); touch(P("QA/Calibration/Calibration_Record_2024.txt"), 400)
    open(P("HR/Salary/Salary_2025.csv"), "w").write("name,salary\nSomchai,50000\n"); touch(P("HR/Salary/Salary_2025.csv"), 6)
    open(P("Manuals/Thai_Panel_Installation_Guide.txt"), "w", encoding="utf-8").write("คู่มือขั้นตอนการติดตั้งตู้ควบคุมไฟฟ้า\nตรวจสอบการเดินสายไฟควบคุมก่อนจ่ายไฟ\nโครงการ PP0984B\n"); touch(P("Manuals/Thai_Panel_Installation_Guide.txt"), 3)
    open(P("Thumbs.db"), "wb").write(b"\x00\x01")
    open(P("Projects/PP0984B/Design/~$Control_Wiring_List_2025.xlsx"), "wb").write(b"lock")
    print("samples written to", root)

if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "sample-documents")
