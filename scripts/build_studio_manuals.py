#!/usr/bin/env python3
"""Build the CableSimPro manuals from the repository's real Linux screenshots."""
from pathlib import Path
import os
import cairosvg

from reportlab.lib.pagesizes import A4
from reportlab.lib.units import mm
from reportlab.lib import colors
from reportlab.lib.colors import HexColor
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.platypus import (
    BaseDocTemplate, PageTemplate, Frame, Paragraph, Spacer, PageBreak,
    Table, TableStyle, Image, HRFlowable, KeepTogether
)
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.cidfonts import UnicodeCIDFont
from reportlab.lib.utils import ImageReader

ROOT = Path(__file__).resolve().parents[1]
ASSETS = ROOT / "docs" / "images" / "studio-linux"
OUT = ROOT / "artifacts"
OUT.mkdir(parents=True, exist_ok=True)
USER_PDF = OUT / "CableSimPro_User_Manual_CN.pdf"
TECH_PDF = OUT / "CableSimPro_Technical_Manual_CN.pdf"
LOGO_SVG = ASSETS / "cablesimpro-mark.svg"
LOGO_PNG = OUT / "cablesimpro-official-mark.png"

MAIN_SHA = os.environ.get("GITHUB_SHA", "da06a0ad88e3f03a6cfe04435bae6a17bd334822")
MAIN_SHORT = MAIN_SHA[:7]
SCREENSHOT_BASE = "6b872c7"

pdfmetrics.registerFont(UnicodeCIDFont("STSong-Light"))
CN = "STSong-Light"
NAVY = HexColor("#12283A")
BLUE = HexColor("#0064BC")
SIGNAL = HexColor("#00A6E4")
COPPER = HexColor("#C47A3D")
GREEN = HexColor("#2E8A73")
INK = HexColor("#202A33")
MUTED = HexColor("#5D6873")
LINE = HexColor("#D9E0E6")
PALE = HexColor("#F5F7F9")
PALE_BLUE = HexColor("#EFF5F9")
WHITE = colors.white

PAGE_W, PAGE_H = A4
LM, RM, TM, BM = 17*mm, 17*mm, 17*mm, 16*mm
FRAME_W, FRAME_H = PAGE_W-LM-RM, PAGE_H-TM-BM

styles = getSampleStyleSheet()
styles.add(ParagraphStyle(name="CoverKicker", fontName=CN, fontSize=8.5, leading=13,
    textColor=BLUE, spaceAfter=8))
styles.add(ParagraphStyle(name="CoverTitle", fontName=CN, fontSize=30, leading=40,
    textColor=NAVY, spaceAfter=3))
styles.add(ParagraphStyle(name="CoverEnglish", fontName="Helvetica", fontSize=12, leading=17,
    textColor=MUTED, spaceAfter=9))
styles.add(ParagraphStyle(name="CoverSub", fontName=CN, fontSize=10.5, leading=17,
    textColor=INK, spaceAfter=5, wordWrap="CJK"))
styles.add(ParagraphStyle(name="CoverMeta", fontName=CN, fontSize=7.7, leading=12,
    textColor=MUTED, wordWrap="CJK"))
styles.add(ParagraphStyle(name="H1Manual", fontName=CN, fontSize=17, leading=24,
    textColor=NAVY, spaceBefore=1, spaceAfter=7, wordWrap="CJK"))
styles.add(ParagraphStyle(name="H2Manual", fontName=CN, fontSize=11.8, leading=16,
    textColor=BLUE, spaceBefore=6, spaceAfter=4, wordWrap="CJK"))
styles.add(ParagraphStyle(name="BodyManual", fontName=CN, fontSize=8.8, leading=13.7,
    textColor=INK, spaceAfter=4, wordWrap="CJK"))
styles.add(ParagraphStyle(name="SmallManual", fontName=CN, fontSize=7.4, leading=10.8,
    textColor=MUTED, spaceAfter=3, wordWrap="CJK"))
styles.add(ParagraphStyle(name="CaptionManual", fontName=CN, fontSize=7.2, leading=10,
    textColor=MUTED, alignment=1, spaceAfter=2, wordWrap="CJK"))
styles.add(ParagraphStyle(name="TableHeadManual", fontName=CN, fontSize=7.7, leading=10.5,
    textColor=WHITE, wordWrap="CJK"))
styles.add(ParagraphStyle(name="TableCellManual", fontName=CN, fontSize=7.5, leading=10.8,
    textColor=INK, wordWrap="CJK"))
styles.add(ParagraphStyle(name="CalloutManual", fontName=CN, fontSize=8.1, leading=12.2,
    textColor=INK, wordWrap="CJK"))
styles.add(ParagraphStyle(name="CodeManual", fontName="Courier", fontSize=7.1, leading=10,
    textColor=NAVY))

def P(text, style="BodyManual"):
    return Paragraph(text, styles[style])

def H1(text):
    return P(text, "H1Manual")

def H2(text):
    return P(text, "H2Manual")

def table(rows, widths, header=NAVY):
    t = Table(rows, colWidths=widths, repeatRows=1, hAlign="LEFT")
    t.setStyle(TableStyle([
        ("BACKGROUND",(0,0),(-1,0),header),
        ("ROWBACKGROUNDS",(0,1),(-1,-1),[WHITE,PALE]),
        ("GRID",(0,0),(-1,-1),0.4,LINE),
        ("VALIGN",(0,0),(-1,-1),"TOP"),
        ("LEFTPADDING",(0,0),(-1,-1),6),
        ("RIGHTPADDING",(0,0),(-1,-1),6),
        ("TOPPADDING",(0,0),(-1,-1),5),
        ("BOTTOMPADDING",(0,0),(-1,-1),5),
    ]))
    return t

def note(text, accent=BLUE):
    t = Table([[P(text, "CalloutManual")]], colWidths=[FRAME_W])
    t.setStyle(TableStyle([
        ("BACKGROUND",(0,0),(-1,-1),PALE_BLUE),
        ("BOX",(0,0),(-1,-1),0.45,LINE),
        ("LINEBEFORE",(0,0),(0,-1),2.5,accent),
        ("LEFTPADDING",(0,0),(-1,-1),9),
        ("RIGHTPADDING",(0,0),(-1,-1),9),
        ("TOPPADDING",(0,0),(-1,-1),7),
        ("BOTTOMPADDING",(0,0),(-1,-1),7),
    ]))
    return t

def bullets(items):
    return [P("• " + x, "BodyManual") for x in items]

def img_path(rel):
    p = ASSETS / rel
    if not p.exists():
        raise FileNotFoundError(f"Missing screenshot: {p}")
    return p

def image(rel, max_w=FRAME_W, max_h=112*mm):
    path = img_path(rel)
    iw, ih = ImageReader(str(path)).getSize()
    scale = min(max_w/iw, max_h/ih)
    return Image(str(path), width=iw*scale, height=ih*scale)

def figure(rel, caption, max_w=FRAME_W, max_h=112*mm):
    return KeepTogether([
        image(rel, max_w, max_h),
        Spacer(1, 1.5*mm),
        P(caption, "CaptionManual")
    ])

def pair(rel1, cap1, rel2, cap2, max_h=59*mm):
    w = (FRAME_W-5*mm)/2
    cells = [
        KeepTogether([image(rel1, w, max_h), Spacer(1,1*mm), P(cap1,"CaptionManual")]),
        KeepTogether([image(rel2, w, max_h), Spacer(1,1*mm), P(cap2,"CaptionManual")])
    ]
    t = Table([cells], colWidths=[w+2.5*mm,w+2.5*mm])
    t.setStyle(TableStyle([
        ("VALIGN",(0,0),(-1,-1),"TOP"),
        ("LEFTPADDING",(0,0),(-1,-1),0),
        ("RIGHTPADDING",(0,0),(-1,-1),2.5*mm),
        ("TOPPADDING",(0,0),(-1,-1),0),
        ("BOTTOMPADDING",(0,0),(-1,-1),0),
    ]))
    return t

def codebox(lines):
    paras = [P(x.replace("&","&amp;").replace("<","&lt;").replace(">","&gt;"),"CodeManual") for x in lines]
    t = Table([[paras]], colWidths=[FRAME_W])
    t.setStyle(TableStyle([
        ("BACKGROUND",(0,0),(-1,-1),PALE),
        ("BOX",(0,0),(-1,-1),0.45,LINE),
        ("LEFTPADDING",(0,0),(-1,-1),8),
        ("RIGHTPADDING",(0,0),(-1,-1),8),
        ("TOPPADDING",(0,0),(-1,-1),6),
        ("BOTTOMPADDING",(0,0),(-1,-1),6),
    ]))
    return t

class ManualDoc(BaseDocTemplate):
    def __init__(self, path, running_title):
        super().__init__(path, pagesize=A4, title=running_title,
                         author="CableSimPro", subject="Cable Studio 官方产品手册")
        self.running_title = running_title
        frame = Frame(LM, BM, FRAME_W, FRAME_H, leftPadding=0, rightPadding=0,
                      topPadding=0, bottomPadding=0, id="main")
        self.addPageTemplates([PageTemplate(id="main", frames=[frame], onPage=self.chrome)])

    def chrome(self, c, doc):
        if doc.page == 1:
            return
        c.saveState()
        c.setStrokeColor(LINE)
        c.setLineWidth(0.45)
        c.line(LM, PAGE_H-11*mm, PAGE_W-RM, PAGE_H-11*mm)
        c.line(LM, 10.5*mm, PAGE_W-RM, 10.5*mm)
        c.setFillColor(MUTED)
        c.setFont(CN, 7)
        c.drawString(LM, PAGE_H-8.2*mm, "CableSimPro  /  Cable Studio")
        c.drawRightString(PAGE_W-RM, PAGE_H-8.2*mm, self.running_title)
        c.drawString(LM, 6.5*mm, f"截图基线 {SCREENSHOT_BASE}  |  文档基线 {MAIN_SHORT}")
        c.drawRightString(PAGE_W-RM, 6.5*mm, f"{doc.page:02d}")
        c.restoreState()

def brand_lockup():
    if not LOGO_PNG.exists():
        cairosvg.svg2png(url=str(LOGO_SVG), write_to=str(LOGO_PNG),
                         output_width=672, output_height=600)
    mark = Image(str(LOGO_PNG), width=18*mm, height=16.1*mm)
    word = Paragraph(
        '<font name="Helvetica-Bold" color="#12283A">Cable</font>'
        '<font name="Helvetica-Bold" color="#0064BC">Sim</font>'
        '<font name="Helvetica-Bold" color="#12283A">Pro</font>',
        ParagraphStyle("BrandWordmark", fontName="Helvetica-Bold", fontSize=21, leading=24)
    )
    t = Table([[mark, word]], colWidths=[22*mm,65*mm], rowHeights=[18*mm])
    t.setStyle(TableStyle([
        ("VALIGN",(0,0),(-1,-1),"MIDDLE"),
        ("LEFTPADDING",(0,0),(-1,-1),0),
        ("RIGHTPADDING",(0,0),(-1,-1),2),
        ("TOPPADDING",(0,0),(-1,-1),0),
        ("BOTTOMPADDING",(0,0),(-1,-1),0),
    ]))
    return t

def cover(title, english, subtitle):
    meta = Table([
        [P("产品  CableSimPro / Cable Studio","CoverMeta"),
         P("软件代码基线  main @ " + MAIN_SHORT,"CoverMeta")],
        [P("截图来源  Linux x86_64 真实界面","CoverMeta"),
         P("截图提交  " + SCREENSHOT_BASE,"CoverMeta")],
        [P("文档日期  2026-12-10","CoverMeta"),
         P("文档性质  当前代码基线说明，非发行公告","CoverMeta")],
    ], colWidths=[82*mm,85*mm])
    meta.setStyle(TableStyle([
        ("LINEABOVE",(0,0),(-1,0),0.7,BLUE),
        ("VALIGN",(0,0),(-1,-1),"TOP"),
        ("LEFTPADDING",(0,0),(-1,-1),0),
        ("RIGHTPADDING",(0,0),(-1,-1),5),
        ("TOPPADDING",(0,0),(-1,-1),6),
        ("BOTTOMPADDING",(0,0),(-1,-1),4),
    ]))
    return [
        Spacer(1,23*mm),
        brand_lockup(),
        Spacer(1,30*mm),
        P("CABLESIMPRO  /  OFFICIAL DOCUMENTATION","CoverKicker"),
        P(title,"CoverTitle"),
        P(english,"CoverEnglish"),
        HRFlowable(width=35*mm, thickness=2, color=BLUE, hAlign="LEFT",
                   spaceBefore=2, spaceAfter=12),
        P(subtitle,"CoverSub"),
        Spacer(1,62*mm),
        meta,
        Spacer(1,6*mm),
        P("封面仅使用仓库官方 Logo；正文截图来自 docs/images/studio-linux，不含生成式 mock 图片。","SmallManual"),
        PageBreak()
    ]

def build_user():
    s = cover("用户使用手册","USER MANUAL",
              "应用操作指南  /  登录与本机模式 · 型号设计 · 载流量研究 · Agent · 工程交付")

    s += [
        H1("01  使用范围与工作主线"),
        P("CableSimPro / Cable Studio 面向电缆厂技术部门和科研人员，围绕两项核心任务组织：电缆型号设计，以及指定型号在给定敷设与环境条件下的载流量校核。型号、工程、研究、运行记录和交付文件之间通过明确引用关联。"),
        table([
            [P("工作对象","TableHeadManual"),P("用户要完成的任务","TableHeadManual"),P("主要交付","TableHeadManual")],
            [P("电缆型号","TableCellManual"),P("导入或建立结构、补齐参数与来源、执行适用标准核对、管理版本。","TableCellManual"),P("型号版本、规格书","TableCellManual")],
            [P("工程与研究","TableCellManual"),P("选择型号版本，配置敷设与工况，运行方法并检查结果。","TableCellManual"),P("保存运行、计算书","TableCellManual")],
        ],[28*mm,94*mm,45*mm]),
        H2("一条推荐工作链"),
        table([
            [P("顺序","TableHeadManual"),P("操作","TableHeadManual"),P("检查点","TableHeadManual")],
            [P("1","TableCellManual"),P("进入本机工作台或登录已配置的组织账号。","TableCellManual"),P("确认当前模式与账号连接状态。","TableCellManual")],
            [P("2","TableCellManual"),P("在型号库选择型号，或新建 / 导入型号。","TableCellManual"),P("核对结构、材料、来源和版本。","TableCellManual")],
            [P("3","TableCellManual"),P("新建工程，选择型号并设置敷设和工况。","TableCellManual"),P("所有工程输入均有来源或明确责任人。","TableCellManual")],
            [P("4","TableCellManual"),P("预检并运行适用的计算方法。","TableCellManual"),P("检查拒算项、验证等级和方法边界。","TableCellManual")],
            [P("5","TableCellManual"),P("保存运行并从交付文件页导出。","TableCellManual"),P("交付文件引用正确的型号版本和运行。","TableCellManual")],
        ],[18*mm,88*mm,61*mm]),
        note("状态区分：可设计不等于可计算；预检通过不等于工程审批；导出文件不等于正式签发。工程师仍需完成复核和签审。",COPPER),
        PageBreak(),

        H1("02  登录、本机工作模式与启动"),
        P("启动页提供云端组织账号入口和本机工作台入口。本机模式可用于本地型号库、工程和本地计算；云端账号、AI 额度及超算能力需要相应服务端部署和连接配置。"),
        figure("user-guide/01-sign-in-and-offline.png","图 1. 登录与离线入口。此截图显示云端账号服务未配置，可直接进入本机工作台。"),
        H2("源码运行"),
        codebox([
            "python -m pip install -r backend/requirements.txt",
            "cd studio",
            "npm ci",
            "npm run build",
            "npm start",
            "浏览器访问 http://127.0.0.1:8200/"
        ]),
        *bullets([
            "源码运行需要 Python 3.11+、Node.js 22.19+ 和 Git。",
            "默认宿主端口为 8200，只监听本机回环地址；开发热更新界面默认使用 8201。",
            "发行包应使用与操作系统一致的版本：Linux 运行 start.sh，Windows 运行 start.cmd。不要混用两个平台的发行包。",
            "云端登录未配置时不要反复尝试；本机工作台仍可使用。"
        ]),
        H2("常用环境变量"),
        table([
            [P("变量","TableHeadManual"),P("作用","TableHeadManual")],
            [P("CABLE_STUDIO_PORT","TableCellManual"),P("本机宿主端口，默认 8200。","TableCellManual")],
            [P("CABLE_STUDIO_HOME","TableCellManual"),P("工程与型号工作区目录，默认仓库下 .data/studio。","TableCellManual")],
            [P("CABLE_STUDIO_PYTHON","TableCellManual"),P("计算核心和插件使用的 Python 可执行文件。","TableCellManual")],
        ],[57*mm,110*mm]),
        PageBreak(),

        H1("03  型号库、工程与型号选择"),
        P("型号库按系列、规格和版本组织资料。进入具体规格后，先核对制造商 / 来源、规格标识、芯数、电压等级、结构层、审核状态和数据身份。型号卡片上出现结构图，不代表该型号的所有计算输入都完整。"),
        figure("user-guide/02-model-library.png","图 2. 型号库：按系列和规格浏览；区分公开资料、结构演示和可用于计算的输入。"),
        Spacer(1,3*mm),
        figure("pages/08-create-project.png","图 3. 新建工程：左侧选择型号，右侧设置工程名称、敷设方式和工况。截图内数值属于演示输入。",max_h=87*mm),
        *bullets([
            "新建工程时选择具体型号版本，再选敷设模板并填写环境与负荷参数。",
            "截图中的 1 m 埋深、1 K.m/W 土壤热阻率、25 C 环境温度和 300 A 负荷是演示值，不是软件通用默认值或工程建议值。",
            "一个工程可以包含多项研究；研究应明确引用型号版本和工程模型。"
        ]),
        PageBreak(),

        H1("04  新建型号与导入结构表"),
        pair("pages/09-create-model.png","图 4. 新建型号：系列、制造商、规格、电压、芯数、来源及结构参数。",
             "pages/10-import-structure-table.png","图 5. 导入结构表：文件、工作表、列映射、系列声明和预览。",max_h=63*mm),
        H2("手工建立型号"),
        *bullets([
            "先选择已有系列，或创建新系列；填写制造商、型号标识、U0 / U / Um、芯数、来源和执行标准。",
            "结构参数应按实际层次录入。尺寸、电阻、材料物性和温限均应有单位及出处。",
            "如果采用标准参考值，必须明确声明所依据的标准和版本；不要把标准上限写成厂家实测值。",
            "通过标准生成初始结构仍需逐项核对，不能把自动生成等同于产品批准。"
        ]),
        H2("导入 Excel / CSV"),
        table([
            [P("步骤","TableHeadManual"),P("操作","TableHeadManual"),P("检查重点","TableHeadManual")],
            [P("1 选择文件","TableCellManual"),P("选择 XLSX、CSV 或支持的表格文件。","TableCellManual"),P("确认文件、工作表和原始数据行。","TableCellManual")],
            [P("2 选择工作表","TableCellManual"),P("指定要导入的工作表及数据起始行。","TableCellManual"),P("表头和数据行不要错位。","TableCellManual")],
            [P("3 列对应","TableCellManual"),P("将厂家列映射到软件结构字段。","TableCellManual"),P("核对字段含义、单位和重复映射。","TableCellManual")],
            [P("4 系列声明","TableCellManual"),P("填写厂家、系列、芯数、电压和标准信息。","TableCellManual"),P("声明来源、材料和建模假设。","TableCellManual")],
            [P("5 预览导入","TableCellManual"),P("查看逐行解析结果和错误单元格，再人工确认。","TableCellManual"),P("缺项、错误行或结构闭合失败不可忽略。","TableCellManual")],
        ],[27*mm,66*mm,74*mm]),
        note("导入是数据解析和草稿建立，不等于型号审核或发布。错误行默认应先修正；不要用猜测值填补未知层厚、材料或电阻。",COPPER),
        PageBreak(),

        H1("05  型号详情、组件、标准核对与版本"),
        pair("model-details/20-section-and-parameters.png","图 6. 结构断面和参数。",
             "model-details/21-components.png","图 7. 组件清单。",max_h=60*mm),
        Spacer(1,3*mm),
        pair("model-details/22-standard-checks.png","图 8. 标准核对结果。",
             "model-details/23-ampacity-table.png","图 9. 型号载流量表。",max_h=57*mm),
        H2("核对和版本管理"),
        *bullets([
            "检查结构层顺序、尺寸、材料、导体参数和来源是否完整。",
            "标准核对结果应逐项区分通过、不通过、缺项和未覆盖；未覆盖不是通过。",
            "修改型号时形成草稿或新版本，保留历史版本及其来源。",
            "规格书和载流量表应能回溯到具体型号版本与对应保存记录。"
        ]),
        PageBreak(),

        H1("06  载流量研究：地下敷设输入"),
        P("在工程中选择型号版本后，进入研究工作区。按项目实际资料设置敷设方式、几何布局、埋深、土壤参数、环境温度、负荷和护套接地等输入。"),
        figure("user-guide/03-buried-installation-inputs.png","图 10. 地下敷设输入：截图展示直埋、品字形布置、中心埋深、土壤热阻率、环境温度、负荷、电压、频率和护套接地。"),
        *bullets([
            "选择与实际安装一致的敷设模板，例如直埋、排管或矩形回填的已覆盖子集。",
            "检查几何关系、中心距、埋深、土壤热阻率、环境温度、回路数量和负荷。",
            "护套接地方式会影响金属层损耗；必须依据实际接地设计选择。",
            "对缺少来源的集肤 / 邻近系数、屏蔽损耗参数或材料物性，不要自行假定为零。"
        ]),
        note("地下稳态方法只覆盖封签插件声明的几何、材料和工况子集。分层土壤、土壤干燥、外部热源或未声明的排列应按预检提示拒算。",COPPER),
        PageBreak(),

        H1("07  结果、运行记录与计算书"),
        pair("user-guide/04-ampacity-result.png","图 11. 载流量结果和逐相复核信息。",
             "pages/11-run-history.png","图 12. 研究运行记录。",max_h=64*mm),
        P("结果页展示允许电流、首先到达温限的电缆 / 相、导体温度、损耗分项、热阻以及运行提示。截图中的 918.6 A、51.3 C、90 C 温限和 600 A 保存负荷属于手册示例工况，不是产品额定值，也不是可直接用于其他工程的推荐值。"),
        H2("查看运行记录"),
        *bullets([
            "每次运行应绑定当时的型号版本、敷设、工况和方法版本。",
            "输入或型号版本变化后，旧运行仍可查阅，但应识别为历史结果；需要当前结果时重新预检和运行。",
            "对比不同工况时，先确认比较口径相同，例如单回路能力、全回路共同能力或其他回路固定负荷下的条件上限。"
        ]),
        figure("user-guide/06-calculation-report-delivery.png","图 13. 交付文件：按全部、计算书和规格书分类，搜索并下载已保存文件。",max_h=76*mm),
        *bullets([
            "计算书从已保存运行记录生成；导出过程不重新求解。",
            "下载前检查文件对应的工程、型号版本、运行编号和方法边界。",
            "导出文件不等于审核、批准或正式签发。"
        ]),
        PageBreak(),

        H1("08  空气、周期与应急工作台"),
        pair("pages/12-air-rating.png","图 14. 空气敷设工作台；页面明确显示方法未完成独立基准验证。",
             "pages/13-periodic-rating.png","图 15. 周期负荷温升：需要用户提供有来源的阶跃响应。",max_h=62*mm),
        H2("空气敷设"),
        P("当前空气方法仅覆盖三根等负荷单芯电缆接触品字形、非连续梯架 / 夹具及规定墙面净距等条件；不覆盖多层桥架、连续托架、强迫通风、平排 / 垂直排列、铠装和多芯电缆。当前验证等级为 unverified，不应作为已验证交付方法。"),
        H2("周期负荷"),
        P("周期工作台消费用户提供且来源可追溯的阶跃温升响应，计算周期稳态温升。它不会自动生成电缆或管道热网络，也不输出完整周期载流量推导或温限批准结论。"),
        Spacer(1,2*mm),
        figure("pages/14-emergency-rating.png","图 16. 应急负荷校核：给定阶跃响应子集；允许持续时间受已提供响应范围约束。",max_h=78*mm),
        P("应急方法仅有指定参考案例的基准证据，不代表完整 IEC 60853 应急方法。不要对未观测响应尾部作外推，也不要把周期温升结果当成应急载流量。"),
        PageBreak(),

        H1("09  Agent、账号与超算"),
        figure("pages/15-agent-workspace.png","图 17. Agent 工作区。截图中模型未配置，提示先配置模型服务；工作台仍可独立使用。",max_h=79*mm),
        *bullets([
            "Agent 用于检索工程对象、解释已有结果、组织任务和提出修改方案。",
            "模型配置通过 DEEPSEEK_API_KEY，或 CABLE_STUDIO_MODEL_BASE_URL / MODEL_ID / MODEL_API_KEY 等环境变量完成；密钥只放在服务端环境变量中。",
            "写操作以待审提案呈现，工程师检查对象、版本和变更内容后再接受。",
            "Agent 生成的文字不是计算结果；数值必须来自实际运行记录或工具返回。"
        ]),
        pair("user-guide/07-account-dialog.png","图 18. 我的 / 账号页：当前云端账号未连接。",
             "pages/18-organization-quotas.png","图 19. 组织额度页：当前云端服务未连接。",max_h=58*mm),
        pair("pages/19-hpc-and-jobs.png","图 20. 超算与任务页：当前云端服务未连接。",
             "pages/17-remote-receipts.png","图 21. 超算结果回执：本地读取 JSON，不联网、不重跑作业。",max_h=58*mm),
        note("账号、组织额度和超算截图均为未连接 / 未配置状态。它们说明界面入口与回执查看方式，不证明线上登录、配额结算或 Slurm 集群已经联调通过。",COPPER),
        PageBreak(),

        H1("10  旧工程迁移与安全提示"),
        figure("pages/16-legacy-migration.png","图 22. 旧版工程记录：只读查询，不会把归档数据自动迁入新版工程。",max_h=83*mm),
        *bullets([
            "旧版归档页用于查看归档 SQLite 导出的 JSON 记录，保留旧 ID 和原字段，不运行求解器、不写入新版工程。",
            "迁移前先使用旧版归档工具生成 JSON 并完成校验；确认来源和记录完整后，再按实际迁移流程处理。",
            "升级前停止 Studio 并创建完整工作区快照；程序目录和工程数据目录应分离。",
            "不要把客户型号、组织账号、令牌或密钥放入公开反馈或截图。"
        ]),
        note("推荐每次正式交付前复核：型号版本、材料和尺寸来源、工况输入、方法适用范围、验证等级、运行状态和交付文件来源。",GREEN)
    ]
    ManualDoc(USER_PDF,"CableSimPro 用户使用手册").build(s)

def build_technical():
    s = cover("技术手册","TECHNICAL MANUAL",
              "技术实现说明  /  软件分层 · 数据契约 · 计算插件 · 方法范围 · 验证证据")

    s += [
        H1("01  产品技术定位与代码分层"),
        P("CableSimPro / Cable Studio 是围绕电缆型号、工程工况、研究运行和技术交付组织的工程工作台。设计重点是将交互、领域对象、研究调度、计算插件和交付记录分层；工程公式由封签插件执行，界面和 Agent 通过宿主操作层访问同一套业务能力。"),
        table([
            [P("层次","TableHeadManual"),P("代码位置","TableHeadManual"),P("职责","TableHeadManual")],
            [P("交互层","TableCellManual"),P("studio/ui","TableCellManual"),P("React / TypeScript 工作台、型号库、研究页面、Agent 对话与结果卡。","TableCellManual")],
            [P("宿主层","TableCellManual"),P("studio/host","TableCellManual"),P("Node.js 本机服务、HTTP API、操作层、存储、Agent 服务、报告和规格书。","TableCellManual")],
            [P("领域核心","TableCellManual"),P("studio/core、cablesim_sdk","TableCellManual"),P("型号、敷设、工况、研究和运行的领域数据契约及插件调用协议。","TableCellManual")],
            [P("计算层","TableCellManual"),P("plugins/*","TableCellManual"),P("独立计算能力；声明输入输出、方法版本、验证案例和拒算边界。","TableCellManual")],
        ],[26*mm,49*mm,92*mm]),
        H2("运行和安全边界"),
        *bullets([
            "Studio 宿主默认监听 127.0.0.1，管理本机工作区并服务前端。",
            "Python 核心与插件按明确契约交互；Node 宿主不复制 IEC 计算公式。",
            "工作台和 Agent 共用宿主操作层，Agent 写操作通过提案和人工接受关口。",
            "插件执行前核对发行封签；输入或输出不符合契约时拒绝保存成功结果。"
        ]),
        note("软件界面中的某个入口存在，不代表该能力在所有结构和工况下都已实现或通过验证。",COPPER),
        PageBreak(),

        H1("02  型号数据、来源与版本"),
        P("型号库复用既有电缆型号数据模型、Types 工作空间、型号方案 / 审核 / 发布表。系列保存成员关系、原始结构表、固定预览和版本引用；计算结果不直接写进系列资料。"),
        pair("model-details/20-section-and-parameters.png","图 1. 型号结构与参数视图。",
             "model-details/21-components.png","图 2. 型号组件视图。",max_h=61*mm),
        H2("结构表导入链"),
        table([
            [P("阶段","TableHeadManual"),P("接口 / 数据动作","TableHeadManual"),P("关键约束","TableHeadManual")],
            [P("上传","TableCellManual"),P("POST /api/type-library/imports/upload","TableCellManual"),P("保存原件、SHA-256、工作表、表头和建议映射。","TableCellManual")],
            [P("词汇与映射","TableCellManual"),P("GET /api/type-library/vocabulary；GET/POST mappings","TableCellManual"),P("字段单位和参考出处明确；列索引从 0 开始，不能重复映射。","TableCellManual")],
            [P("预览","TableCellManual"),P("POST /api/type-library/imports/preview","TableCellManual"),P("固定 preview_id / digest；逐行列出缺项、错误单元格和结构闭合。","TableCellManual")],
            [P("提交","TableCellManual"),P("POST /api/type-library/imports/commit","TableCellManual"),P("要求人工确认；原件或预览摘要变化时拒绝提交。","TableCellManual")],
        ],[24*mm,69*mm,74*mm]),
        *bullets([
            "每个原始值保留显示值、SI 值、文件摘要、表名、行列位置、方法版本和来源可信分档。",
            "公式不求值，不将电子表格缓存值当成原始数字；地区格式不明确的逗号数字拒绝猜测。",
            "缺项型号可保存为草稿，但不完整型号不能计算。型号草稿、来源确认、审核和发布是不同状态。"
        ]),
        PageBreak(),

        H1("03  电缆几何与 CAD 工件"),
        figure("technical-guide/01-armored-three-core-cad.png","图 3. Cable Studio CAD 视图：三芯钢带铠装电缆样例，包含梯阶剖切 / 完整装配视图和 STEP 下载入口。",max_h=108*mm),
        P("该截图展示的是型号库 CAD 查看器中的样例结构。界面明确标注非比例示意；因此截图用于说明结构层次、视图切换和 STEP 工件入口，不应用来读取制造尺寸或推断所有型号都能生成同等精度的 B-Rep。"),
        H2("几何对象的边界"),
        *bullets([
            "型号结构参数是几何构建的输入；组件和层次必须有来源与单位。",
            "断面预览、非比例示意、三维装配视图和精确 B-Rep 是不同层级，不应互相替代。",
            "STEP 导出是 CAD 工件交付；是否满足制造或下游 CAD 约束，需要按具体型号和工件验证。",
            "缺失层厚、材料或结构闭合信息时，不应根据成品外径猜测内部几何。"
        ]),
        PageBreak(),

        H1("04  IEC 60287 稳态计算：损耗与热阻"),
        figure("technical-guide/02-steady-state-losses-and-thermal-resistance.png","图 4. 稳态运行结果中的损耗分项、热阻项和逐相导体温度。图中数值属于截图演示工况。",max_h=91*mm),
        P("当前地下稳态能力由 cablesim.iec60287 插件执行，方法声明采用 IEC 60287-1-1:2023 和 IEC 60287-2-1:2023。插件版本和能力方法版本以 plugin.json 为准；当前 steady-rating 方法版本为 1.2.0。"),
        H2("物理量与单位"),
        table([
            [P("量","TableHeadManual"),P("含义","TableHeadManual"),P("单位","TableHeadManual")],
            [P("I","TableCellManual"),P("导体电流有效值","TableCellManual"),P("A","TableCellManual")],
            [P("W","TableCellManual"),P("单位长度损耗","TableCellManual"),P("W/m","TableCellManual")],
            [P("T / G","TableCellManual"),P("径向层热阻 / 土壤热阻矩阵","TableCellManual"),P("K.m/W","TableCellManual")],
            [P("Delta T","TableCellManual"),P("相对环境的温升","TableCellManual"),P("K","TableCellManual")],
            [P("theta","TableCellManual"),P("绝对温度","TableCellManual"),P("C 或 K，按接口字段","TableCellManual")],
        ],[28*mm,92*mm,47*mm]),
        H2("代表性关系式"),
        P("圆柱同心层的径向热阻可写为：<b>T_k = rho_th,k * ln(r_(k+1) / r_k) / (2*pi)</b>。其中 rho_th,k 为材料热阻率，r_k 和 r_(k+1) 为该层内外半径。单位长度损耗通过相应热阻形成温升；实际计算还要按导体、介质、屏蔽、铠装和外部土壤热路组合，并迭代导体电阻与温度。"),
        P("均匀半空间土壤采用镜像热源表达自热与互热。对接收电缆 i，土壤温升由各热源 j 的热阻系数与其实际损耗 W_j 叠加；不能将不同电缆负荷静默平均。以上关系用于解释模型结构，不替代标准条文或插件完整方程。","SmallManual"),
        note("地下稳态方法覆盖的是插件声明的几何、材料、接地和排列子集。分层土壤、多介质分区、土壤干燥和未建模外部热源不在当前方法边界内。",COPPER),
        PageBreak(),

        H1("05  载流量结果契约与参数扫描"),
        figure("technical-guide/03-six-case-ampacity-sweep.png","图 5. 六点土壤热阻率扫描：图表和右侧数据表来自同一保存研究的六个真实采样点。",max_h=91*mm),
        P("载流量不是脱离工况的单一常数。结果必须与型号版本、敷设、环境、负荷口径、方法版本和输入摘要一起解释。"),
        H2("rating_basis 结果口径"),
        table([
            [P("kind","TableHeadManual"),P("显示名","TableHeadManual"),P("含义","TableHeadManual")],
            [P("single_circuit","TableCellManual"),P("单回路能力","TableCellManual"),P("仅一个回路；内部三相互热仍参与，按该回路电缆温限求上限。","TableCellManual")],
            [P("common_balanced","TableCellManual"),P("全回路共同能力","TableCellManual"),P("所有回路采用相同平衡 RMS 电流，任一电缆先到温限即限制共同电流。","TableCellManual")],
            [P("conditional_fixed_load","TableCellManual"),P("其他回路固定负荷下的条件上限","TableCellManual"),P("只调目标回路，其他电缆保持保存负荷；各条件上限不能同时使用。","TableCellManual")],
        ],[43*mm,47*mm,77*mm]),
        *bullets([
            "扫描点是逐点真实调用插件的结果；失败点保留缺口，不插值填造。",
            "不同负荷口径不能混在同一排名中。单次 rating 与 simultaneous rating 不是同一结果。",
            "图表是对保存工件的可视化；重新计算会产生新的运行记录，不覆盖历史。"
        ]),
        PageBreak(),

        H1("06  空气敷设与 IEC 60853 响应子集"),
        pair("pages/12-air-rating.png","图 6. 空气自由敷设工作台，显示未完成独立基准验证。",
             "pages/13-periodic-rating.png","图 7. 周期温升工作台，输入用户提供的阶跃响应。",max_h=63*mm),
        H2("空气敷设 air-rating 1.0.0"),
        P("按 IEC 60287-2-1:2023 的空气热边界实现。当前仅覆盖三根等负荷单芯电缆接触品字形、非连续梯架 / 夹具，以及至相邻墙面净距不小于 0.5 倍等效外径的受限安装。当前验证等级为 unverified，缺少独立公开载流量基准复算。"),
        P("未覆盖连续托架、平排 / 垂直排列、多层桥架、封闭沟道、强迫通风、风速影响、相邻热源、铠装、皱纹护套、三芯 / 多芯电缆、不等负荷和不相切布置。日照输入必须有表面材料或吸收系数来源及显式辐照度。"),
        H2("周期负荷 IEC 60853 periodic 1.0.0"),
        P("仅热独立回路和用户提供、来源可追溯的额定阶跃响应；采用有限记忆线性叠加计算周期稳态温升。方法验证等级为 unverified。它不自动生成电缆 / 管内热网络，不覆盖多回路互热，不输出完整周期载流量推导或温限批准结论。"),
        PageBreak(),

        H1("07  应急响应与 TB 880 参考链"),
        figure("pages/14-emergency-rating.png","图 8. 应急负荷工作台：显示给定响应曲线、参考电流和适用边界。",max_h=87*mm),
        P("IEC 60853 应急能力只执行热独立回路和给定、有来源的额定阶跃响应子集。当前 reference-benchmark 证据为 IEC 60853-2 AMD1:2008 附录 F.6.2：参考电流 1550 A，六小时应急电流 2131 A。该案例是指定参考点，不代表完整 IEC 60853 应急方法。"),
        *bullets([
            "插件不从电缆结构自动生成电缆 / 管道热网络参数。",
            "允许时长只在已提供响应范围内计算；未观测响应尾部不外推。",
            "三回路组、管内热路及未核对的完整标准推导明确未覆盖。",
            "TB 880 相关能力用于指定出版物算例的参考复现；保留历史公式口径，不替代 IEC 2023 通用工程计算。"
        ]),
        PageBreak(),

        H1("08  FEM、仿真工件与超算边界"),
        figure("technical-guide/04-fem-case-plan.png","图 9. FEM 工况计划页面。页面明确说明只生成计划，不求解、不生成网格，也不会提交超算。",max_h=100*mm),
        P("仿真研究接口由 cablesim.simulation 提供，输入为保存的 SI 领域文档。宿主负责保存输入、发行锁、运行状态、工件及摘要，并按管理员配置提交 Slurm；宿主不实现热、电磁或电热算法。"),
        table([
            [P("能力","TableHeadManual"),P("分析类型","TableHeadManual"),P("主要工件 / 结果","TableHeadManual")],
            [P("transient-temperature","TableCellManual"),P("暂态","TableCellManual"),P("仿真包、温度场、温度历史；导体温度曲线、峰值和到温限时间。","TableCellManual")],
            [P("sheath-losses","TableCellManual"),P("频域","TableCellManual"),P("仿真包、护套损耗与损耗系数；电流相量和单位长度损耗。","TableCellManual")],
            [P("electrothermal-steady","TableCellManual"),P("稳态","TableCellManual"),P("仿真包、温度场；收敛温度场、迭代历史和残差。","TableCellManual")],
        ],[43*mm,27*mm,97*mm]),
        note("FEM 工况计划截图不是网格、求解或温度云图证据。没有实际求解工件、求解器日志和验证数据时，不得宣称 FEM 已完成。",COPPER),
        PageBreak(),

        H1("09  方法验证、插件身份与可信等级"),
        figure("technical-guide/05-method-and-validation-evidence.png","图 10. 方法与验证依据页：展示本机插件声明的验证说明、引用文件和适用状态。",max_h=92*mm),
        P("方法页展示的是插件声明，不是一次实时测试，也不自动判定工程审批。验证等级只适用于声明的案例和分支。"),
        table([
            [P("方法能力","TableHeadManual"),P("方法版本","TableHeadManual"),P("验证等级","TableHeadManual"),P("边界摘要","TableHeadManual")],
            [P("地下稳态 steady-rating","TableCellManual"),P("1.2.0","TableCellManual"),P("reference-benchmark","TableCellManual"),P("指定 TB 880 / IEC 2023 算例和分支；均匀土壤或单一回填区。","TableCellManual")],
            [P("空气 air-rating","TableCellManual"),P("1.0.0","TableCellManual"),P("unverified","TableCellManual"),P("三根单芯接触品字形、非连续梯架 / 夹具受限条件。","TableCellManual")],
            [P("周期 IEC 60853","TableCellManual"),P("1.0.0","TableCellManual"),P("unverified","TableCellManual"),P("给定阶跃响应的周期温升，不是完整周期载流量。","TableCellManual")],
            [P("应急 IEC 60853","TableCellManual"),P("1.0.0","TableCellManual"),P("reference-benchmark","TableCellManual"),P("只覆盖 Annex F.6.2 指定参考案例。","TableCellManual")],
            [P("钢丝铠装 SL 热路","TableCellManual"),P("1.0.0","TableCellManual"),P("reference-benchmark","TableCellManual"),P("仅三芯圆导体钢丝铠装 SL 热路子集。","TableCellManual")],
        ],[43*mm,20*mm,34*mm,70*mm]),
        *bullets([
            "reference-benchmark 表示列出的参考案例或分支有对照，不代表整项标准认证。",
            "unverified 表示存在执行路径但独立验证证据不足，不应作为已验证交付方法。",
            "未覆盖或明确拒算的输入不能通过 UI 字段或 Agent 绕过。"
        ]),
        PageBreak(),

        H1("10  交付文件、Agent 与工作区可靠性"),
        H2("正式交付"),
        *bullets([
            "规格书固定引用型号版本和内容摘要。",
            "计算书引用已保存的完整运行，保留输入、方法、结果、适用范围和追溯信息。",
            "交付生成只读取保存对象与运行，不重新求解，不创建来源运行，不自动审核或批准。",
            "载流量表与研究报告按其对应来源记录生成；不能把普通单次研究冒充完整载流量表。"
        ]),
        H2("Agent"),
        *bullets([
            "Agent 通过宿主操作层调用软件能力，与用户操作共享同一业务逻辑。",
            "工具输出中的数值和结果卡来自真实对象或运行记录；模型生成文字不构成工程数值。",
            "写操作以提案形式提交；用户审阅对象版本和字段差异后接受。审核、批准和签发不交给 Agent。"
        ]),
        H2("工作区和发行"),
        *bullets([
            "一个工作区同一时刻只允许一个 Studio 宿主或维护进程使用。",
            "工作区快照包含型号库、工程输入与运行、规格书 / 计算书、上传原件、CAD 工件、对话和审阅记录；逐文件记录 SHA-256。",
            "恢复前校验文件清单、摘要和数据库兼容性；不兼容或摘要不符时拒绝恢复。",
            "Windows 与 Linux 独立构建和验收，不能把一个平台的构建成功当作另一个平台已验收。"
        ]),
        H2("云账号、AI 与 HPC"),
        P("本机工作台可以不登录使用。云账号通过 OIDC 与 Control Plane 接入；未配置时不生成示例账号、额度或超算结果。AI 密钥从环境变量读取，不写入工程文件或日志。HPC 任务由管理员配置的 Slurm 连接和插件发行锁驱动；没有真实调度器回执和资源计量，不得宣称已完成云端结算。"),
        note("本手册区分代码中已实现的能力、插件声明的适用子集、验证等级和外部部署依赖。正式工程使用前，应核对当前发行包、方法版本和项目输入。",GREEN)
    ]
    ManualDoc(TECH_PDF,"CableSimPro 技术手册").build(s)

def main():
    if not LOGO_SVG.exists():
        raise FileNotFoundError(LOGO_SVG)
    build_user()
    build_technical()
    for p in (USER_PDF, TECH_PDF):
        if not p.exists() or p.stat().st_size < 30000:
            raise RuntimeError(f"PDF missing or unexpectedly small: {p}")
        print(f"Created {p} ({p.stat().st_size} bytes)")

if __name__ == "__main__":
    main()
