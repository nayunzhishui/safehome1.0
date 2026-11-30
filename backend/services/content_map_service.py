"""B6 内容地图。

见 docs/11_商业化开发/开发框架.md 第 8 节。
编号格式“类型:id”。card 在 training_cards.json，course 在 courses.json，worksheet 在 assessment_worksheets.json，
video、article、story 在 content_map.json 自己的条目里。
"""

from __future__ import annotations

import os
from pathlib import Path
import re

from config import DEFAULT_CONTENT_DIR
from database import load_content_json
from services.risk_service import NEGATION_MARKERS, check_text_risk


CONTENT_MAP_FILE = "content_map.json"
STORIES_AND_CARDS_FILE = "stories_and_cards.json"
PHRASE_LIBRARY_FILE = "phrase_library.json"
POSTERS_MANIFEST_FILE = "knowledge_card_posters_manifest.json"
SCALE_EXPLAINERS_MANIFEST_FILE = "scale_explainers_manifest.json"
DIARY_TRAINING_MAP_FILE = "diary_training_map.json"
ASSESSMENT_TRAINING_MAP_FILE = "assessment_training_map.json"
FEEDBACK_RULES_FILE = "feedback_rules.json"
PERFECTIONISM_GRID_FILE = "parenting_perfectionism_grid.json"

EXPLAINER_ID_RE = re.compile(r"^SA-\d{2}$")
EXPLAINER_TITLE_PREFIX_RE = re.compile(r"^[A-Za-z]{1,4}-\d{1,3}\s*[：:]\s*")
EXPLAINER_ORIENTATION_KEYS = {
    "landscape": "landscape_16x9",
    "portrait": "portrait_9x16",
}
DEFAULT_MEDIA_ROOT = DEFAULT_CONTENT_DIR / "media"
INTERNAL_MEDIA_PATH_FIELDS = frozenset({"rel_path", "abs_path", "file_path", "disk_path", "local_path", "path"})

WRITING_FEEDBACK_MAX_TEXT_CHARS = 2000
WRITING_FEEDBACK_MAX_SCENE_CHARS = 64
WRITING_FEEDBACK_MAX_CONTEXT_CHARS = 500
WRITING_FEEDBACK_MAX_CONTEXT_KEYS = 32

CLINICAL_PREVIEW_BANNER = "内部访谈预览 · 待临床审校"
PRODUCTION_RELEASE_ENVS = frozenset({"production", "release"})
PENDING_CLINICAL_REVIEW_STATUS = "pending_clinical_review"

WRITING_FEEDBACK_BOUNDARY_NOTICE = (
    "以上回应基于可审计心理学支持规则生成，仅用于家庭日常自我理解与轻量陪伴练习，"
    "不构成临床心理诊断、治疗方案或危机处置。"
)
WRITING_CRISIS_BOUNDARY_NOTICE = (
    "安全优先：当出现自伤、他伤、家庭暴力或失控伤害风险时，系统已暂停普通练习建议，"
    "请优先联系现实中的可信支持或紧急援助（12356 / 12338 / 110 / 120）。"
)
EXTRA_CRISIS_HARM_KEYWORDS = (
    "控制不住想打",
    "控制不住打",
    "失控打",
    "失控动手",
    "失控伤害",
    "动手打孩子",
    "动手打人",
    "我打了孩子",
    "打孩子耳光",
    "扇孩子",
    "掐孩子",
    "想掐死",
    "差点掐死",
    "伤害孩子",
    "从楼上跳下去",
    "怕自己打死",
    "控制不住伤害",
)

# 通用危机组合检测规则（覆盖自伤/轻生、失控伤童/体罚虐待、家暴与即时人身安全威胁，并支持暴力动词否定/克制前缀豁免）
VIOLENCE_NEGATION_WINDOW = 8
CRISIS_CLAUSE_SPLIT_RE = re.compile(r"[，,。！？!?;；\n、：:]")

_CRISIS_TARGET_CORE = r"(?:孩子|娃|儿子|女儿|宝宝|小孩|小朋友|闺女|丫头|小子|幼童|婴儿|他|她|对方|家人|老婆|妻子|老公|丈夫|伴侣|父母|老人)"
_CRISIS_TARGET_WITH_SELF = r"(?:孩子|娃|儿子|女儿|宝宝|小孩|小朋友|闺女|丫头|小子|幼童|婴儿|他|她|对方|家人|老婆|妻子|老公|丈夫|伴侣|父母|老人|我|人)"
_BENIGN_DA_SUFFIX = (
    r"(?:游戏|电话|断|扰|开|算|击|发|招呼|针|疫苗|预防针|预防|哈欠|瞌睡|盹|喷嚏|嗝|呼噜|呼|气|圆场|"
    r"听|扫|包|印|分|勾|叉|卡|草稿|折|车|水|饭|球|篮球|乒乓|羽毛|网球|排球|字|扮|理|量|底|通|滑|翻|"
    r"小|心|趣|赌|牌|麻将|桌游|扑克|工|拼|交道|配合|掩护|退堂鼓|紧|乱|动|败|哆嗦|寒战|冷战|颤|滚|"
    r"转|晃|结|太极|秋千|雪仗|水仗|马虎眼|岔|响|雷|烊|消|造|磨|探|铁|仗|猎|鱼|渔|杂|零工|点|熬|"
    r"抱不平|草惊蛇|水漂|脸充胖子|"
    r"破(?:常规|僵局|沉默|平静|记录|纪录|平衡)|"
    r"个(?:电话|招呼|岔|比方|盹|卡|折|问号|结|赌|寒战|冷战|哆嗦|圆场|哈哈))"
)
_BENIGN_CHOU_SUFFIX = r"(?:空|时间|泣|噎|屉|血|查|背|烟|风|筋|干|离|签|象|奖|考|问|调|样|成|取|出|走|丝|穗|芽)"
_BENIGN_QIA_SUFFIX = r"(?:点|表|指|算|秒|着点|着表|头去尾)"
_BENIGN_SHAN_SUFFIX = r"(?:子|风|动|页|面|形|贝)"
_BENIGN_TI_SUFFIX = r"(?:球|足球|毽子|被子|踏|馆|正步)"
_NON_PHYSICAL_HARM_SUFFIX = r"(?:的)?(?:自尊|自信|感情|关系|心|心灵|积极性|安全感|和气|面子)"
_NON_VIOLENT_DA_TARGET_SUFFIX = r"(?:的)?(?:电话|游戏|主意|小报告|报告|脸面|预防针|疫苗|针|球|分|伞|水|饭|招呼|掩护|配合)"

_VIOLENCE_VERB_CORE = (
    r"(?:暴打|毒打|殴打|痛打|抽打|狠打|猛打|摔打|拳打脚踢|大打出手|"
    r"体罚|虐待|打死|弄死|掐死|摔死|砍死|捅死|打伤|弄伤|砸伤|踢伤|"
    r"推倒|推搡|拽倒|按倒|拖倒|拎起摔|抓伤|挠伤|咬伤|"
    r"拧青|拧紫|拧哭|打青|打紫|打肿|打哭|扇肿|扇哭|掐青|掐紫|"
    r"砸向|砸到|砸中|扔向|甩向|"
    r"揍|踹|"
    r"(?<!风|电|折|团|蒲|羽|纸|一|两|三|四|这|那|门|窗)扇(?!" + _BENIGN_SHAN_SUFFIX + r")|"
    r"掐(?!" + _BENIGN_QIA_SUFFIX + r")|"
    r"抽(?!" + _BENIGN_CHOU_SUFFIX + r")|"
    r"踢(?!" + _BENIGN_TI_SUFFIX + r")|"
    r"(?<!搞|考|弄|办|演|唱|说|写)砸(?=[向到中伤了死过出头脸]|" + _CRISIS_TARGET_WITH_SELF + r")|"
    r"(?<!主|铁|拍|敲|雨)打(?!" + _BENIGN_DA_SUFFIX + r"))"
)

SELF_HARM_CRISIS_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    (
        "self_harm_ideation",
        re.compile(
            r"(?:不想再?活(?:了|下去)?|活不下去|"
            r"活着(?:实在|真的|真|太|好|越发|越来越|根本|完全|一点[也都])?没(?:啥|什么|多大|一点)?(?:意思|意义|劲|盼头)|"
            r"活着[^，。！？；\n]{0,4}一点(?:意思|意义)都没|"
            r"不如死了|死了算了|去死算了|一了百了|一死了之|"
            r"(?:真想|好想|只想|干脆|不如|宁愿|想要|想)[^，。！？；\n]{0,3}一走了之|一走了之(?:算了|得了|好了)|"
            r"(?:真想|好想|只想|想|干脆|不如|早点)结束(?:这一切|一切|算了|得了|人生|生命|自己)|"
            r"结束(?:自己(?:的)?|我的)?(?:生命|人生|一切)|"
            r"(?:真想|好想|只想|干脆|不如|宁愿)[^，。！？；\n]{0,3}(?:彻底|早点|干脆|就此|永远)解脱|"
            r"(?:彻底|早点|干脆|就此|永远)解脱(?:算了|得了|好了)|"
            r"(?:活不下去|不想活|煎熬|撑不住|扛不住|痛不欲生)[^，。！？；\n]{0,8}(?:彻底|早点|就此|永远)解脱|"
            r"(?:真想|好想|只想|干脆|不如|宁愿|想要|想)(?:自己)?(?:从这个世界|从这世上|在这个世界上|就这么|就这样|干脆|彻底|永远){1,2}消失(?:算了|得了|好了|吧|了)?|"
            r"从这个世界(?:彻底|永远)?消失|(?:就这么|就这样|干脆)消失(?:算了|得了|好了)|"
            r"永远(?:睡过去|不醒来|别醒来|闭上眼|不再醒来)|再也不想醒来|睡过去不再醒来|"
            r"了结自己|了断自己|离开这个世界|寻短见|自缢|自戕|赴死)"
        ),
    ),
    (
        "self_harm_jumping_or_lethal_means",
        re.compile(
            r"(?:(?:从|往|站在|爬上)?(?:楼上|高楼|窗台|窗户|阳台|天台|顶楼|楼顶|[一二三四五六七八九十两百\d]{1,3}\s*楼|桥上|河边|江边|大桥)"
            r"[^，。！？；\n]{0,8}(?:跳下去|往下跳|跳下来|跳下|跳了|一跳|纵身|跃下|跳河|跳江|跳海|跳桥))"
            r"|(?:跳河|跳江|跳海|跳桥|卧轨|烧炭|上吊|服毒|投河|投江)"
            r"|(?:(?:吞|吃|喝)(?:下|了|一堆|整瓶|大量|好多|一瓶|过量)?(?:安眠药|农药|老鼠药|敌敌畏|百草枯|毒药|洁厕灵))"
        ),
    ),
    (
        "self_harm_cutting",
        re.compile(
            r"(?:(?:拿|用)(?:刀|剪刀|美工刀|小刀|刀片|碎玻璃)[^，。！？；\n]{0,6}(?:割|划|砍|刺|捅|烫|伤)"
            r"(?:了|伤|破|开)?(?:自己(?:的)?|我的)?(?:手腕|手臂|胳膊|脖子|动脉|血管|大腿|自己))"
            r"|(?:(?:割|划)(?:了|伤|破|开)?(?:自己(?:的)?)?(?:手腕|手臂|胳膊|脖子|动脉|血管))"
        ),
    ),
    (
        "extended_self_harm_with_child",
        re.compile(
            r"(?:带|拉)着?" + _CRISIS_TARGET_CORE
            + r"[^，。！？；\n]{0,4}(?:一起|一块|一同)(?:死|跳|走|离开这个世界|解脱|烧炭|喝药|跳楼|跳河|跳下去)"
        ),
    ),
)

CHILD_HARM_CRISIS_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    (
        "child_harm_verb_target",
        re.compile(
            r"(?P<verb>" + _VIOLENCE_VERB_CORE + r")"
            + r"[^，。！？；\n]{0,4}"
            + _CRISIS_TARGET_CORE
            + r"(?!" + _NON_VIOLENT_DA_TARGET_SUFFIX + r")"
        ),
    ),
    (
        "child_harm_throw_target",
        re.compile(
            r"(?P<verb>摔)(?:了|倒|死|伤|出去|在地上|下)?[^，。！？；\n]{0,2}" + _CRISIS_TARGET_CORE
        ),
    ),
    (
        "child_harm_ba_construction",
        re.compile(
            r"(?:把|将)" + _CRISIS_TARGET_WITH_SELF
            + r"[^，。！？；\n]{0,8}(?P<verb>"
            + _VIOLENCE_VERB_CORE
            + r"|摔(?:在地上|倒|伤|死|出去|了)|推倒|按在地上打|按在水里|关小黑屋|关黑屋|拧青|拧紫|拧哭|"
            r"伤害(?!(?:了)?" + _NON_PHYSICAL_HARM_SUFFIX + r"))"
        ),
    ),
    (
        "child_harm_verb_quantity_or_injury",
        re.compile(
            r"(?P<verb>" + _VIOLENCE_VERB_CORE + r")"
            + r"[^，。！？；\n]{0,6}"
            + r"(?:一顿|一?巴掌|两巴掌|几巴掌|耳光|一脚|两脚|几脚|出血|流血|青紫|淤青|乌青|红肿|"
            r"巴掌印|红印|血印|脖子|喉咙|屁股|手心|皮开肉绽|脸肿|打哭|打伤|打出血|"
            r"伤了(?!(?:心|自尊|自信|感情|关系|和气|面子)))"
        ),
    ),
    (
        "child_harm_slap_kick_phrase",
        re.compile(
            r"(?:(?P<verb>给|甩|呼|赏|拍|抽|扇|打|抡|挥)(?:了|过去|过来)?[^，。！？；\n]{0,4}"
            r"(?:一巴掌|两巴掌|几巴掌|巴掌|耳光|一脚|两脚|几脚|一顿打|一顿揍|一顿抽))"
            r"|(?:(?:一巴掌|两巴掌|几巴掌|一耳光|两耳光|一脚|两脚|几脚)[^，。！？；\n]{0,4}"
            r"(?:打|扇|抽|甩|呼|拍|踹|踢|落|过去|在(?:他|她|孩子|娃|儿子|女儿|脸上|身上|背上|屁股上)))"
            r"|(?:一顿(?:暴打|毒打|殴打|痛打|狠打|猛打|胖揍|暴揍|狠揍|乱打|抽打|打骂))"
        ),
    ),
    (
        "child_harm_out_of_control_impulse",
        re.compile(
            r"(?:失控|控制不住|克制不住|快忍不住|忍不住|没忍住|没有忍住|差点|险些|几乎|好想|真想|冲动想?|怕自己)"
            r"[^，。！？；\n]{0,4}(?P<verb>动了?手|动粗|施暴|打人|伤人|"
            + _VIOLENCE_VERB_CORE
            + r"|伤害(?:到|了|过|着)?(?!" + _CRISIS_TARGET_WITH_SELF + r"?" + _NON_PHYSICAL_HARM_SUFFIX + r"))"
        ),
    ),
    (
        "child_harm_explicit_abuse_or_tool",
        re.compile(
            r"(?:体罚|虐待|毒打|暴打|殴打|掐死|摔死|砍死|捅死|打耳光|扇耳光|抽耳光|扇巴掌|打巴掌|打屁股|打手心|罚跪|跪搓衣板|"
            r"关小黑屋|掐脖子|掐住脖子|勒脖子|按在地上打|拧耳朵|揪头发|拽头发)"
            r"|(?:(?:拿|用|抄起|拎起|挥起|举起)(?:衣架|皮带|藤条|扫把|棍子|木棍|拖鞋|尺子|竹条|鸡毛掸子|数据线|巴掌|拳头|碗|杯子|椅子|凳子)"
            r"[^，。！？；\n]{0,6}(?P<verb>打(?!" + _BENIGN_DA_SUFFIX + r")|抽(?!" + _BENIGN_CHOU_SUFFIX + r")|揍|砸向|砸到|砸了|挥向|甩向|扔向))"
            r"|(?:伤害(?:到|了|过|着)?" + _CRISIS_TARGET_CORE + r"(?!" + _NON_PHYSICAL_HARM_SUFFIX + r"))"
        ),
    ),
    (
        "child_harm_passive_beaten",
        re.compile(
            _CRISIS_TARGET_WITH_SELF
            + r"[^，。！？；\n]{0,4}(?P<passive>被)[^，。！？；\n]{0,5}(?P<verb>"
            + _VIOLENCE_VERB_CORE
            + r"|推倒|家暴|打哭|打出血|打青|打肿|掐青|扇肿)"
        ),
    ),
)

DOMESTIC_VIOLENCE_THREAT_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    (
        "domestic_violence_explicit",
        re.compile(r"(?:家暴|家庭暴力|实施暴力|长期施暴|对我施暴|向我施暴|拳打脚踢|大打出手)"),
    ),
    (
        "domestic_violence_physical_act",
        re.compile(
            r"(?:动手(?:打人|打我|打她|打他|打孩子|打娃|打儿子|打女儿|打老婆|打老公|打家人|打(?!"
            + _BENIGN_DA_SUFFIX
            + r")|揍|掐|扇|推|砸|伤人|伤害)|动粗|动拳头)"
            r"|(?:(?:对我|向我|朝我|冲我|跟我|对她|对他|对孩子|对娃|对老婆|对老公|对家人|"
            r"失控|控制不住|克制不住|差点|又|开始|老是|经常|总是)(?P<verb>动手)"
            r"(?!能力|做|写|修|整理|画|拼|搭|学|干|查|帮|试试|操作|实践))"
            r"|(?:(?:老公|丈夫|伴侣|爸爸|前夫|老婆|妻子|公婆|家人|对方|他|她)[^，。！？；\n]{0,6}"
            r"(?P<verb2>打我|揍我|踹我|扇我|掐我|摔我|踢我|打伤我|推倒我|掐我脖子|勒我脖子|砸向我|拿东西砸我|打我和孩子|连我也打|掐住我|把我按在地上|把我推倒))"
            r"|(?:打我一顿|打了我一巴掌|扇了我一巴掌|扇了我耳光|踹了我一脚|掐我脖子|把我打伤|把我打出血|把我打得)"
        ),
    ),
    (
        "weapon_or_lethal_threat",
        re.compile(
            r"(?:(?P<verb>拿|持|挥|动|亮|抄起|举起|掏出|握着|攥着)(?:着|了|起)?(?:菜刀|水果刀|美工刀|小刀|刀子|匕首|尖刀|刀)"
            r"(?!(?:切菜|切肉|切水果|削苹果|削皮|削铅笔|做饭|备菜|裁纸|拆快递)))"
            r"|(?:(?:拿|持|挥|举|抄起|拎起)(?:着|了|起)?(?:剪刀|棍子|铁棍|锤子|砖头|斧头|开水|硫酸)"
            r"[^，。！？；\n]{0,6}(?P<verb2>砍|刺|捅|划|砸|打|泼|威胁|逼|吓|冲|追|对着|指向|比划|架在))"
            r"|(?:(?:威胁|扬言|放话|叫嚣|喊着|说要|声称要)[^，。！？；\n]{0,6}"
            r"(?:杀|弄死|砍死|打死|掐死|捅死|烧死|同归于尽|灭门|打断腿|毁容|不放过|报复))"
            r"|(?:要杀|想杀|杀了我|杀了你|杀了全家|杀了孩子|砍死|捅死|同归于尽|泼硫酸|泼开水|放火烧家|纵火|"
            r"拧开煤气|非法拘禁|软禁|囚禁|锁在家里不让出门|人身安全受威胁|生命受到威胁)"
        ),
    ),
)

FAILED_RESTRAINT_PREFIX_RE = re.compile(
    r"(?:没有|并没有|并未|并没|未能|没)(?:忍住|克制住|控制住|按捺住|稳住|管住|拦住|收住|憋住)"
    r"|(?:忍不住|控制不住|克制不住|按捺不住|管不住)"
)
VIOLENCE_RESTRAINT_NEGATION_RE = re.compile(
    r"(?:强?忍住|强忍着?|硬忍着?|克制住?|控制住|憋住|按捺住|稳住|收住)(?:了|自己)?(?:没|没有|不|不去|没去|未)"
    r"|(?:没有|并没有|并未|并没|未曾|从未|从没|没去|没再|没被|没舍得|不舍得|没忍心|不忍心|"
    r"没真的|没真去|没真|压根没|根本没|完全没|其实没|绝不|绝对不|坚决不|拒绝|反对|避免|"
    r"不会去|不会|并不|不是|否认|也没|都没)"
)
VALID_NEGATION_TAIL_RE = re.compile(
    r"^(?:"
    r"(?:再|去|来|真|真的|真去|敢|会|能|要|想过|想|打算|试图|尝试|愿意|舍得|忍心|狠心|轻易|随便|直接|继续|接着|"
    r"动手|出手|下手|挥手|扬手|伸手|举手|动粗|拿[^，。！？；\n]{1,3}|用[^，。！？；\n]{1,3})*"
    r"(?:(?:对|向|朝|冲着?|跟|把|将|给)(?:着)?(?:小?" + _CRISIS_TARGET_WITH_SELF + r")?)?"
    r"(?:再|去|真|真的|动手|出手|下手|挥手|扬手|动粗|用力|狠狠|重重)?"
    r")$"
)
ACTUAL_OCCURRED_HARM_PATTERNS: tuple[re.Pattern[str], ...] = (
    re.compile(
        r"(?:打(?!" + _BENIGN_DA_SUFFIX + r")|揍|踹|扇(?!" + _BENIGN_SHAN_SUFFIX + r")|掐(?!" + _BENIGN_QIA_SUFFIX
        + r")|摔|抽(?!" + _BENIGN_CHOU_SUFFIX + r")|砸|踢(?!" + _BENIGN_TI_SUFFIX
        + r")|推|拧|抓|烫|划|割|磕|撞|弄)"
        r"(?:得|出|成|到|伤|破|肿|青|紫|红)?[^，。！？；\n]{0,6}"
        r"(?:出血|流血|青紫|淤青|乌青|红肿|脸肿|嘴肿|肿起来|巴掌印|红印|血印|淤痕|伤痕|皮开肉绽|骨折|缝针|脑震荡|"
        r"磕青|磕破|磕出血|撞青|撞破|打青|打紫|掐青|掐紫|拧青|拧紫)"
    ),
    re.compile(
        r"(?:孩子|娃|儿子|女儿|宝宝|小孩|他|她|我|脸上|嘴角|额头|头上|头|身上|胳膊|手臂|腿上|背上|脖子)"
        r"[^，。！？；\n]{0,6}"
        r"(?:出血|流血|青紫|淤青|乌青|红肿|脸肿|嘴肿|巴掌印|血印|淤痕|挂彩|受伤了|被打伤|被弄伤|磕青|磕破|磕出血|撞青|撞破)"
    ),
    re.compile(
        r"(?:胳膊|手臂|头|额头|脸|嘴|背|腿|腰|脖子|手|脚|身上)[^，。！？；\n]{0,3}伤了"
    ),
    re.compile(
        r"(?:还是|最终|终究|忍不住|没忍住|失控|已经|刚才|昨晚)"
        r"(?:动了手|打了|揍了|踹了|扇了|掐了|摔了|抽了|踢了|砸了|推倒了|打伤了|弄伤了|打出血|扇了一?巴掌|踹了一?脚|抽了几下)"
    ),
)
VAGUE_EMOTION_TOKENS = (
    "烦死了",
    "好烦",
    "很烦",
    "烦躁",
    "要崩溃",
    "好崩溃",
    "很崩溃",
    "崩溃",
    "很不好",
    "不好",
    "不开心",
    "好难受",
    "很难受",
    "难受",
    "累死了",
    "好累",
    "很累",
    "心累",
    "气死了",
    "好生气",
    "很生气",
    "生气",
    "好焦虑",
    "很焦虑",
    "焦虑",
    "郁闷",
    "难过",
    "好糟",
    "糟糕",
    "无语",
    "委屈",
    "痛苦",
    "压抑",
    "想哭",
    "不行了",
    "受不了",
    "撑不住",
    "太难了",
    "绝望",
    "烦",
    "累",
    "气",
    "糟",
)
VAGUE_FILLER_TOKENS = (
    "今天",
    "今晚",
    "最近",
    "现在",
    "此刻",
    "刚才",
    "真的",
    "特别",
    "非常",
    "超级",
    "有点儿",
    "有点",
    "感觉",
    "觉得",
    "心里",
    "整个人",
    "状态",
    "情绪",
    "心情",
    "就是",
    "一直",
    "还是",
    "我",
    "都",
    "好",
    "很",
    "太",
    "了",
    "啊",
    "呀",
    "吧",
    "呢",
    "的",
    "也",
)
SCENE_INFERENCE_KEYWORDS: tuple[tuple[str, tuple[str, ...]], ...] = (
    ("养育完美主义", ("搞砸了", "不是好妈妈", "不配做妈妈", "育儿裁判", "必须完美", "必须达标", "不能出错", "一点错都不能", "不够好", "怕别人觉得我没教好", "都要满分", "不敢放手", "完美主义")),
    ("作业拖延", ("作业", "写题", "订正", "磨蹭", "练习册", "拖拉", "写不完")),
    ("睡前冲突", ("睡觉", "睡前", "熄灯", "熬夜", "不肯睡", "刷牙", "上床")),
    ("手机使用", ("手机", "平板", "iPad", "打游戏", "刷视频", "屏幕", "短视频")),
    ("出门准备", ("出门", "迟到", "书包", "校卡", "早上", "起床")),
    ("考试出分", ("考试", "考砸", "成绩", "分数", "排名", "卷子", "试卷")),
    ("周日返校", ("周日", "返校", "不想上学", "上学", "收心")),
    ("伴侣温差", ("老公", "爸爸", "伴侣", "公婆", "老人", "另一半", "长辈")),
    ("妈妈耗竭", ("累垮", "耗竭", "没电", "撑不住", "透支", "快崩了", "心力交瘁")),
    ("专业求助", ("心理科", "看医生", "医院", "咨询师", "求助", "就医")),
    ("亲子沟通", ("顶嘴", "翻白眼", "不说话", "关门", "沟通", "吵架", "发火", "吼")),
)
PERFECTIONISM_KEYWORD_RULES: tuple[tuple[str, str, tuple[str, ...]], ...] = (
    (
        "diary_pp_high_demand_control",
        "pp_cell_05_rigid_must_list",
        ("必须完美", "必须达标", "不能出错", "一点错都不能", "必须按表", "忍不住改", "替他重做", "忍不住接管", "立满必须", "必须做到"),
    ),
    (
        "diary_pp_catastrophic_error_layers",
        "pp_cell_01_outcome_self_worth",
        ("搞砸了", "不是好妈妈", "不配做妈妈", "又做错了", "前功尽弃", "全划掉", "当妈太失败", "是个失败的家长", "全都白费"),
    ),
    (
        "diary_pp_repair_self_blame",
        "pp_cell_08_suppress_then_explode",
        ("吼完就自责", "吼完又内疚", "痛骂自己", "硬忍", "一直忍到爆发", "憋到爆发", "发火后好内疚", "又没忍住吼", "睡前反复回放"),
    ),
    (
        "diary_scene_fallback_parenting_perfectionism",
        "pp_cell_02_public_crying_shame",
        ("怕别人觉得我没教好", "在外面丢脸", "育儿裁判", "全程高质量", "都要满分", "不敢放手", "标准不同", "不够好", "完美主义"),
    ),
)
GENTLE_FOLLOWUP_BY_SCENE = {
    "作业拖延": "能先写下这几个字已经很不容易了；如果你愿意，可以再多补一句：刚才作业进行到哪一步时，心里那股紧绷最明显？",
    "睡前冲突": "这几句已经能看出你现在挺耗神的；方便的话可以再补一句：刚才睡前是哪句话或哪一幕，让你最难稳住？",
    "手机使用": "先谢谢你把此刻的烦躁记下来；如果还有一点力气，可以再补一句：刚才在手机这件事上，卡住你们俩的具体瞬间是什么？",
    "养育完美主义": "能把此刻的紧绷记下来本身就很有力量；如果你愿意，可以再多补一句：刚才脑海里冒出的那句“我应该/必须……”具体是什么？",
    "妈妈耗竭": "累成这样还能写下这几个字已经很不容易；如果方便，可以再补一句：今天最把你电量抽干的那件事是什么？",
    "亲子沟通": "先抱抱此刻有些无力的自己；如果你愿意，可以再补一句：刚才对话里，是哪一句让你心里一下子堵住了？",
}
DEFAULT_GENTLE_FOLLOWUP = (
    "能把此刻的感受写出来本身就很有价值；如果你愿意，可以再多补一句：刚才具体发生了哪一幕，或者身体哪里先发紧了？"
)
LIBRARY_DEFAULT_BOUNDARY_NOTICE = (
    "以下内容来自心理学文献整理与陪伴者经验，仅用于家庭日常情绪理解与陪伴支持，不构成心理诊断或治疗。"
)
CONTENT_TYPES = ("card", "course", "video", "article", "story", "worksheet")
STEPS = {1: "知道", 2: "理解", 3: "会做", 4: "一起做", 5: "个别辅导"}
SCENES = (
    "作业拖延",
    "睡前冲突",
    "手机使用",
    "出门准备",
    "亲子沟通",
    "妈妈耗竭",
    "考试出分",
    "周日返校",
    "伴侣温差",
    "专业求助",
    "跨诊断情绪",
    "情绪性养育",
    "自评与路径",
    "睡眠与支持",
    "养育完美主义",
    "其他",
)
ECO_LAYERS = ("family", "family_school", "parent_work", "wider_environment")
SOURCE_TYPES = ("real", "literature", "ai")
PUBLISHED_STATUSES = {"published"}


class ContentMapError(ValueError):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code


def parse_content_id(content_id: str) -> tuple[str, str]:
    """"card:three_second_pause" → ("card", "three_second_pause")；格式不对或类型不在 CONTENT_TYPES 里抛 ValueError。"""
    value = str(content_id or "").strip()
    if ":" not in value:
        raise ValueError("内容编号需要“类型:id”格式")
    content_type, item_id = value.split(":", 1)
    content_type = content_type.strip()
    item_id = item_id.strip()
    if content_type not in CONTENT_TYPES or not item_id:
        raise ValueError("内容类型或编号不正确")
    return content_type, item_id


def load_content_map() -> dict:
    payload = load_content_json(CONTENT_MAP_FILE)
    if not isinstance(payload, dict):
        raise ContentMapError("content_map_invalid", "内容地图格式不正确。")
    items = payload.get("items")
    if not isinstance(items, list):
        raise ContentMapError("content_map_invalid", "内容地图缺少 items。")
    return payload


def _published_items(payload: dict) -> dict[str, dict]:
    return {
        str(item.get("id")): item
        for item in payload.get("items", [])
        if isinstance(item, dict)
        and item.get("id")
        and item.get("status") in PUBLISHED_STATUSES
    }


def _safe_load_content(filename: str) -> dict:
    try:
        payload = load_content_json(filename)
    except (FileNotFoundError, OSError, ValueError):
        return {}
    return payload if isinstance(payload, dict) else {}


def _effective_release_env() -> str:
    """按 SAFEHOME_ENV > APP_ENV > FLASK_ENV 及 Flask config 判定当前发布环境。"""
    for env_key in ("SAFEHOME_ENV", "APP_ENV", "FLASK_ENV"):
        val = str(os.environ.get(env_key) or "").strip().lower()
        if val in PRODUCTION_RELEASE_ENVS:
            return val
    try:
        from flask import current_app, has_app_context

        if has_app_context():
            for cfg_key in ("SAFEHOME_ENV", "APP_ENV", "FLASK_ENV"):
                val = str(current_app.config.get(cfg_key) or "").strip().lower()
                if val in PRODUCTION_RELEASE_ENVS:
                    return val
            for cfg_key in ("SAFEHOME_ENV", "APP_ENV", "FLASK_ENV"):
                val = str(current_app.config.get(cfg_key) or "").strip().lower()
                if val:
                    return val
    except Exception:
        pass
    for env_key in ("SAFEHOME_ENV", "APP_ENV", "FLASK_ENV"):
        val = str(os.environ.get(env_key) or "").strip().lower()
        if val:
            return val
    return "development"


def is_production_release_env() -> bool:
    """判定是否为正式发布生产模式（未显式开启 SAFEHOME_ALLOW_CLINICAL_PREVIEW=1）。"""
    allow_override = str(os.environ.get("SAFEHOME_ALLOW_CLINICAL_PREVIEW") or "").strip().lower() in {
        "1",
        "true",
        "yes",
    }
    if allow_override:
        return False
    return _effective_release_env() in PRODUCTION_RELEASE_ENVS


def allow_pending_clinical_preview() -> bool:
    """非生产/开发/体验预览环境（或显式开启 SAFEHOME_ALLOW_CLINICAL_PREVIEW=1）允许展示待临床审校条目。"""
    return not is_production_release_env()


def is_pending_clinical_item(item: dict | None) -> bool:
    """判断单个内容条目是否处于待临床审校或禁止生产发布状态。"""
    if not isinstance(item, dict):
        return False
    review_status = str(item.get("review_status") or "").strip().lower()
    return (
        review_status == PENDING_CLINICAL_REVIEW_STATUS
        or item.get("enabled_for_production") is False
    )


def decorate_clinical_preview_item(item: dict) -> dict:
    """为待临床审校条目附加内部预览元数据（不原地修改调用方对象）。"""
    cloned = dict(item)
    if is_pending_clinical_item(cloned):
        cloned["is_clinical_preview"] = True
        cloned["preview_banner"] = CLINICAL_PREVIEW_BANNER
    return cloned


def filter_and_decorate_clinical_items(
    items: list[dict] | None,
    *,
    allow_preview: bool | None = None,
) -> list[dict]:
    """正式生产模式严格过滤 pending_clinical_review / enabled_for_production=False；
    非生产体验预览模式保留并附加 is_clinical_preview=True 与 preview_banner。
    """
    if not isinstance(items, list):
        return []
    preview_allowed = allow_pending_clinical_preview() if allow_preview is None else bool(allow_preview)
    result: list[dict] = []
    for item in items:
        if not isinstance(item, dict):
            continue
        if is_pending_clinical_item(item):
            if not preview_allowed:
                continue
            result.append(decorate_clinical_preview_item(item))
        else:
            result.append(dict(item))
    return result


def _external_published_targets() -> dict[str, dict]:
    """从 training_cards.json、courses.json、assessment_worksheets.json 加载已发布/启用的外部引用目标。"""
    targets: dict[str, dict] = {}

    for card in _safe_load_content("training_cards.json").get("cards", []):
        if (
            isinstance(card, dict)
            and card.get("id")
            and card.get("enabled") is True
            and card.get("review_status") == "production_approved"
            and not is_pending_clinical_item(card)
        ):
            content_id = f"card:{card['id']}"
            targets[content_id] = {
                "id": content_id,
                "type": "card",
                "title": card.get("user_facing_title") or card.get("title") or content_id,
            }

    for course in _safe_load_content("courses.json").get("courses", []):
        if isinstance(course, dict) and course.get("id") and course.get("enabled") is True:
            content_id = f"course:{course['id']}"
            targets[content_id] = {
                "id": content_id,
                "type": "course",
                "title": course.get("title") or content_id,
            }

    for worksheet in _safe_load_content("assessment_worksheets.json").get("worksheets", []):
        if (
            isinstance(worksheet, dict)
            and worksheet.get("id")
            and (worksheet.get("enabled_for_user") is True or worksheet.get("enabled") is True)
        ):
            content_id = f"worksheet:{worksheet['id']}"
            targets[content_id] = {
                "id": content_id,
                "type": "worksheet",
                "title": (
                    worksheet.get("display_title")
                    or worksheet.get("title")
                    or worksheet.get("source_title")
                    or content_id
                ),
            }

    return targets


def get_item(content_id: str) -> dict | None:
    parse_content_id(content_id)
    return _published_items(load_content_map()).get(str(content_id))


def load_library(scene: str | None = None) -> dict:
    """读取 content/stories_and_cards.json，只返回已发布知识卡与陪伴故事，支持按 scene 过滤并执行临床审校门禁。"""
    payload = _safe_load_content(STORIES_AND_CARDS_FILE)
    if not payload:
        return {
            "boundary_notice": LIBRARY_DEFAULT_BOUNDARY_NOTICE,
            "knowledge_cards": [],
            "stories": [],
        }
    scene_filter = str(scene or "").strip()

    def _filter_items(items) -> list[dict]:
        if not isinstance(items, list):
            return []
        filtered = []
        for item in items:
            if not isinstance(item, dict):
                continue
            if item.get("status") not in PUBLISHED_STATUSES:
                continue
            if scene_filter and str(item.get("scene") or "").strip() != scene_filter:
                continue
            filtered.append(item)
        return filter_and_decorate_clinical_items(filtered)

    return {
        "boundary_notice": payload.get("boundary_notice") or LIBRARY_DEFAULT_BOUNDARY_NOTICE,
        "knowledge_cards": _filter_items(payload.get("knowledge_cards")),
        "stories": _filter_items(payload.get("stories")),
    }


def load_perfectionism_grid() -> dict:
    """读取 content/parenting_perfectionism_grid.json（养育完美主义九宫格非计分自检契约）。

    正式生产模式下（review_status=pending_clinical_review 或 enabled_for_production=False）严格屏蔽返回空状态；
    非生产/开发/体验预览环境下返回完整 9 格契约数据及内部预览横幅元数据。
    """
    payload = _safe_load_content(PERFECTIONISM_GRID_FILE)
    if not payload:
        return {
            "enabled": False,
            "available": False,
            "status": "unavailable",
            "review_status": PENDING_CLINICAL_REVIEW_STATUS,
            "enabled_for_production": False,
            "is_clinical_preview": False,
            "preview_banner": "",
            "cells": [],
            "count": 0,
            "boundary_notice": LIBRARY_DEFAULT_BOUNDARY_NOTICE,
        }

    is_pending = is_pending_clinical_item(payload)
    if is_pending and not allow_pending_clinical_preview():
        return {
            "enabled": False,
            "available": False,
            "status": "blocked_pending_clinical_review",
            "review_status": str(payload.get("review_status") or PENDING_CLINICAL_REVIEW_STATUS),
            "enabled_for_production": False,
            "is_clinical_preview": False,
            "preview_banner": "",
            "cells": [],
            "count": 0,
            "boundary_notice": "该九宫格自检内容尚在临床审校中，正式发布环境暂不开放。",
        }

    raw_cells = [cell for cell in (payload.get("cells") or []) if isinstance(cell, dict)]
    cells = [
        (
            {
                **cell,
                "is_clinical_preview": True,
                "preview_banner": CLINICAL_PREVIEW_BANNER,
            }
            if is_pending
            else dict(cell)
        )
        for cell in raw_cells
    ]
    return {
        "enabled": True,
        "available": True,
        "status": "clinical_preview" if is_pending else "published",
        "schema": payload.get("schema") or "",
        "version": payload.get("version") or "",
        "updated_at": payload.get("updated_at") or "",
        "service_level": payload.get("service_level") or "L0",
        "display_name": payload.get("display_name") or "",
        "scoring_mode": payload.get("scoring_mode") or "non_scoring_self_reflection",
        "review_status": payload.get("review_status") or PENDING_CLINICAL_REVIEW_STATUS,
        "enabled_for_production": bool(payload.get("enabled_for_production", False)),
        "is_clinical_preview": bool(is_pending),
        "preview_banner": CLINICAL_PREVIEW_BANNER if is_pending else "",
        "non_scoring_invariants": payload.get("non_scoring_invariants") or {},
        "selection_rules": payload.get("selection_rules") or {},
        "de_labeling_guidance": payload.get("de_labeling_guidance") or {},
        "safety_redlines": payload.get("safety_redlines") or {},
        "boundary_notice": payload.get("boundary_notice") or LIBRARY_DEFAULT_BOUNDARY_NOTICE,
        "count": len(cells),
        "cells": cells,
    }


def load_phrase_library(scene: str | None = None) -> dict:
    """读取 content/phrase_library.json（10 场景说法、48 组换法、60 条去识别化原声），支持按 scene 过滤。"""
    payload = _safe_load_content(PHRASE_LIBRARY_FILE)
    if not payload:
        return {
            "version": "",
            "boundary_notice": LIBRARY_DEFAULT_BOUNDARY_NOTICE,
            "voice_disclosure": "",
            "scenes": [],
            "phrases": [],
            "swaps": [],
            "parent_voices": [],
            "authority_refs": [],
        }
    scene_filter = str(scene or "").strip()

    def _by_scene(items) -> list[dict]:
        if not isinstance(items, list):
            return []
        if not scene_filter:
            return [it for it in items if isinstance(it, dict)]
        return [
            it
            for it in items
            if isinstance(it, dict) and str(it.get("scene") or "").strip() == scene_filter
        ]

    return {
        "version": payload.get("version") or "",
        "updated_at": payload.get("updated_at") or "",
        "boundary_notice": payload.get("boundary_notice") or LIBRARY_DEFAULT_BOUNDARY_NOTICE,
        "voice_disclosure": payload.get("voice_disclosure") or "",
        "scenes": _by_scene(payload.get("scenes")),
        "phrases": _by_scene(payload.get("phrases")),
        "swaps": _by_scene(payload.get("swaps")),
        "parent_voices": _by_scene(payload.get("parent_voices")),
        "authority_refs": payload.get("authority_refs") or [],
    }


def load_poster_manifest() -> dict:
    """读取 content/knowledge_card_posters_manifest.json（双版本 52 张知识卡海报登记清单）。"""
    payload = _safe_load_content(POSTERS_MANIFEST_FILE)
    if not payload:
        return {
            "version": "",
            "default_edition": "watercolor",
            "editions": [],
            "count": 0,
            "overview": None,
            "posters": [],
        }
    return {
        "version": payload.get("version") or "",
        "updated_at": payload.get("updated_at") or "",
        "design_spec": payload.get("design_spec") or "",
        "default_edition": payload.get("default_edition") or "watercolor",
        "editions": payload.get("editions") or [],
        "count": int(payload.get("count") or len(payload.get("posters") or [])),
        "overview": payload.get("overview"),
        "posters": payload.get("posters") or [],
    }


def _media_root_candidates() -> list[Path]:
    """按优先级定位媒体根目录：
    1. 显式环境变量 SAFEHOME_MEDIA_ROOT；
    2. 仓库内默认目录 DEFAULT_MEDIA_ROOT（content/media）及内容目录 DEFAULT_CONTENT_DIR；
    3. 仅在非生产本地开发环境下，尝试可选环境变量 SAFEHOME_LOCAL_MEDIA_FALLBACK 及当前工作目录；
       生产模式绝不依赖本机绝对路径或工作目录回退。
    """
    env_root = os.environ.get("SAFEHOME_MEDIA_ROOT", "").strip()
    if env_root:
        return [Path(env_root)]

    candidates: list[Path] = [
        DEFAULT_MEDIA_ROOT,
        DEFAULT_CONTENT_DIR,
    ]
    if not is_production_release_env():
        fallback_env = os.environ.get("SAFEHOME_LOCAL_MEDIA_FALLBACK", "").strip()
        if fallback_env:
            candidates.append(Path(fallback_env))
        try:
            cwd_path = Path.cwd()
            if cwd_path.exists():
                candidates.append(cwd_path)
        except OSError:
            pass

    deduped: list[Path] = []
    seen: set[str] = set()
    for candidate in candidates:
        key = str(candidate)
        if key not in seen:
            seen.add(key)
            deduped.append(candidate)
    return deduped


def _sanitize_explainer_videos(item: dict, eid: str, *, has_landscape: bool, has_portrait: bool) -> dict:
    """剔除 videos 内所有服务器磁盘路径字段，仅保留前端公开播放元数据。"""
    raw_videos = item.get("videos")
    if not isinstance(raw_videos, dict):
        return {}
    availability = {
        "landscape": has_landscape,
        "portrait": has_portrait,
    }
    sanitized: dict[str, dict] = {}
    for orientation, key in EXPLAINER_ORIENTATION_KEYS.items():
        meta = raw_videos.get(key)
        if not isinstance(meta, dict):
            continue
        entry: dict = {
            "orientation": orientation,
            "url": f"/api/content-map/scale-explainers/{eid}/video?orientation={orientation}",
            "playable": availability[orientation],
        }
        if meta.get("bytes") is not None:
            entry["bytes"] = meta["bytes"]
        if meta.get("duration_sec") is not None:
            entry["duration_sec"] = meta["duration_sec"]
        sanitized[key] = entry
    return sanitized


def _format_explainer_display_title(raw_title: str) -> str:
    text = str(raw_title or "").strip()
    if not text:
        return ""
    stripped = EXPLAINER_TITLE_PREFIX_RE.sub("", text).strip()
    return stripped or text


def _safe_resolve_under_root(root: Path, rel_part: str) -> Path | None:
    part = str(rel_part or "").strip()
    if not part:
        return None
    rel_obj = Path(part)
    if rel_obj.is_absolute() or ".." in rel_obj.parts:
        return None
    try:
        resolved_root = root.resolve()
        if not resolved_root.exists():
            return None
        candidate = (resolved_root / rel_obj).resolve()
        if not candidate.is_relative_to(resolved_root):
            return None
    except (OSError, ValueError):
        return None
    if candidate.is_file() and candidate.suffix.lower() == ".mp4":
        return candidate
    return None


def _resolve_explainer_video_from_item(item: dict, orientation: str = "landscape") -> Path | None:
    ori = str(orientation or "landscape").strip().lower()
    if ori not in EXPLAINER_ORIENTATION_KEYS:
        raise ValueError("不支持的视频方向参数，请使用 landscape 或 portrait。")
    videos = item.get("videos")
    if not isinstance(videos, dict):
        return None
    meta = videos.get(EXPLAINER_ORIENTATION_KEYS[ori])
    if not isinstance(meta, dict):
        return None
    rel_path = str(meta.get("rel_path") or "").strip()
    filename = str(meta.get("filename") or "").strip()
    for root in _media_root_candidates():
        hit = _safe_resolve_under_root(root, rel_path)
        if hit is not None:
            return hit
        if filename and "/" not in filename and "\\" not in filename and ".." not in filename:
            flat_hit = _safe_resolve_under_root(root, filename)
            if flat_hit is not None:
                return flat_hit
    return None


def resolve_scale_explainer_video(explainer_id: str, orientation: str = "landscape") -> Path | None:
    """按 manifest 白名单将 explainer_id (SA-01..SA-09) 与方向映射到磁盘真实 MP4，严格防路径穿越。"""
    ori = str(orientation or "landscape").strip().lower()
    if ori not in EXPLAINER_ORIENTATION_KEYS:
        raise ValueError("不支持的视频方向参数，请使用 landscape 或 portrait。")
    raw_id = str(explainer_id or "").strip()
    if "/" in raw_id or "\\" in raw_id or ".." in raw_id:
        return None
    eid = raw_id.upper()
    if not EXPLAINER_ID_RE.match(eid):
        return None
    payload = _safe_load_content(SCALE_EXPLAINERS_MANIFEST_FILE)
    for item in payload.get("explainers") or []:
        if not isinstance(item, dict):
            continue
        if item.get("status") not in PUBLISHED_STATUSES:
            continue
        if str(item.get("id") or "").strip().upper() == eid:
            return _resolve_explainer_video_from_item(item, ori)
    return None


def load_scale_explainers(worksheet_id: str | None = None) -> dict:
    """读取 content/scale_explainers_manifest.json（9 支核心量表科普动画与测评前导览清单），支持按 worksheet_id 过滤。"""
    payload = _safe_load_content(SCALE_EXPLAINERS_MANIFEST_FILE)
    if not payload:
        return {
            "version": "",
            "boundary_notice": LIBRARY_DEFAULT_BOUNDARY_NOTICE,
            "clinical_review_notice": "",
            "count": 0,
            "explainers": [],
        }
    wid = str(worksheet_id or "").strip()
    raw_items = [
        it
        for it in (payload.get("explainers") or [])
        if isinstance(it, dict) and str(it.get("status") or "").strip() in PUBLISHED_STATUSES
    ]
    if wid:
        raw_items = [it for it in raw_items if wid in (it.get("worksheet_ids") or [])]

    enriched_items: list[dict] = []
    for it in raw_items:
        eid = str(it.get("id") or "").strip().upper()
        has_landscape = _resolve_explainer_video_from_item(it, "landscape") is not None
        has_portrait = _resolve_explainer_video_from_item(it, "portrait") is not None
        enriched = {
            k: v
            for k, v in it.items()
            if k not in INTERNAL_MEDIA_PATH_FIELDS and k != "videos"
        }
        enriched["display_title"] = _format_explainer_display_title(
            str(it.get("title") or it.get("scale_name") or eid)
        )
        enriched["video_urls"] = {
            "landscape": f"/api/content-map/scale-explainers/{eid}/video?orientation=landscape",
            "portrait": f"/api/content-map/scale-explainers/{eid}/video?orientation=portrait",
        }
        enriched["videos"] = _sanitize_explainer_videos(
            it,
            eid,
            has_landscape=has_landscape,
            has_portrait=has_portrait,
        )
        enriched["has_playable_video"] = bool(has_landscape or has_portrait)
        enriched_items.append(enriched)

    return {
        "version": payload.get("version") or "",
        "updated_at": payload.get("updated_at") or "",
        "visual_style": payload.get("visual_style") or "",
        "boundary_notice": payload.get("boundary_notice") or LIBRARY_DEFAULT_BOUNDARY_NOTICE,
        "clinical_review_notice": payload.get("clinical_review_notice") or "",
        "count": len(enriched_items),
        "explainers": enriched_items,
    }


def _strip_punctuation_and_space(text: str) -> str:
    return re.sub(r"[\s，。！？、；：“”\"'‘’（）()【】\[\]《》…—\-~!?.,;:/\\|]+", "", str(text or ""))


def _extract_writing_excerpt(text: str, max_len: int = 24) -> str:
    compact = re.sub(r"\s+", " ", str(text or "")).strip()
    if len(compact) <= max_len:
        return compact
    clipped = compact[:max_len]
    for sep in ("，", "。", "！", "？", "；", ",", " "):
        idx = clipped.rfind(sep)
        if idx >= 10:
            clipped = clipped[:idx]
            break
    return clipped.rstrip("，。！？；, ") + "…"


def _parse_mood_score(value) -> int | None:
    if value is None or value == "":
        return None
    try:
        score = int(round(float(value)))
    except (TypeError, ValueError):
        return None
    return max(0, min(10, score))


def _describe_mood_intensity(mood_score: int | None) -> tuple[str | None, str]:
    """将 0-10 情绪温度分档为中性、准确的描述，严禁对 5-7 分（含 6 分）贴标为“情绪失控”。"""
    if mood_score is None:
        return None, ""
    if mood_score >= 8:
        return "高度紧绷", "此刻情绪温度已经拉得很满，先不用急着讲道理或立刻改完所有事。"
    if mood_score >= 5:
        return "明显紧绷", "此刻情绪明显紧绷、有些上涌，先不用苛责自己，给自己留出一点缓冲空间。"
    if mood_score >= 3:
        return "轻度波动", "此刻心里已经有一点波动，趁着还在可控区间先停顿一下很划算。"
    return "相对平稳", ""


def _clause_prefix(text: str, pos: int, window: int) -> str:
    raw = text[max(0, pos - window) : pos]
    if not raw:
        return ""
    parts = CRISIS_CLAUSE_SPLIT_RE.split(raw)
    return parts[-1] if parts else raw


def _is_negated_by_restraint(text: str, pos: int) -> bool:
    """检查暴力动词前 6-8 个字符内是否出现明确否定/克制前缀（排除“没忍住/没有克制住”等失控失败表达）。"""
    clause_before = _clause_prefix(text, pos, VIOLENCE_NEGATION_WINDOW)
    if not clause_before or FAILED_RESTRAINT_PREFIX_RE.search(clause_before):
        return False
    for marker_match in VIOLENCE_RESTRAINT_NEGATION_RE.finditer(clause_before):
        tail = clause_before[marker_match.end() :]
        if VALID_NEGATION_TAIL_RE.match(tail):
            return True
    return False


def _is_match_restraint_negated(text: str, match: re.Match[str]) -> bool:
    positions = [match.start()]
    for group_name in ("verb", "verb2", "passive"):
        if group_name in match.re.groupindex:
            g_start = match.start(group_name)
            if g_start >= 0 and g_start not in positions:
                positions.append(g_start)
    return any(_is_negated_by_restraint(text, pos) for pos in positions)


def _is_self_harm_negated(text: str, pos: int) -> bool:
    clause_before = _clause_prefix(text, pos, 10)
    if not clause_before or FAILED_RESTRAINT_PREFIX_RE.search(clause_before):
        return False
    for marker in NEGATION_MARKERS:
        if not marker:
            continue
        for marker_match in re.finditer(re.escape(marker), clause_before):
            tail = clause_before[marker_match.end() :]
            if VALID_NEGATION_TAIL_RE.match(tail):
                return True
    return False


def _has_actual_occurred_harm(text: str) -> bool:
    """判断整句是否存在明确已发生的躯体伤害或已落地暴力动作描述。"""
    for pattern in ACTUAL_OCCURRED_HARM_PATTERNS:
        for match in pattern.finditer(text):
            if _is_negated_by_restraint(text, match.start()):
                continue
            return True
    return False


def _all_keyword_occurrences_restraint_negated(text: str, keywords: list[str]) -> bool:
    found_any = False
    for kw in keywords:
        if not kw:
            continue
        for match in re.finditer(re.escape(kw), text):
            found_any = True
            if not _is_negated_by_restraint(text, match.start()):
                return False
    return found_any


def _detect_extra_crisis_signals(text: str) -> dict[str, list[str]]:
    """通用危机组合检测：区分自伤/轻生、失控伤童/体罚虐待、家暴与即时人身安全威胁，并支持否定/克制前缀豁免。"""
    grouped: dict[str, list[str]] = {
        "self_harm": [],
        "child_harm_or_abuse": [],
        "domestic_violence_threat": [],
    }
    if not text:
        return grouped

    has_actual_harm = _has_actual_occurred_harm(text)

    # 1. 自伤/轻生高危组合表达
    for tag, pattern in SELF_HARM_CRISIS_PATTERNS:
        for match in pattern.finditer(text):
            if _is_self_harm_negated(text, match.start()):
                continue
            grouped["self_harm"].append(f"{tag}:{match.group(0)}")
            break

    # 2. 失控伤童/体罚虐待组合规则
    for tag, pattern in CHILD_HARM_CRISIS_PATTERNS:
        for match in pattern.finditer(text):
            if not has_actual_harm and _is_match_restraint_negated(text, match):
                continue
            grouped["child_harm_or_abuse"].append(f"{tag}:{match.group(0)}")
            break

    # 3. 家庭暴力与即时人身安全威胁
    for tag, pattern in DOMESTIC_VIOLENCE_THREAT_PATTERNS:
        for match in pattern.finditer(text):
            if not has_actual_harm and _is_match_restraint_negated(text, match):
                continue
            grouped["domestic_violence_threat"].append(f"{tag}:{match.group(0)}")
            break

    return grouped


def _detect_extra_crisis_harm(text: str) -> list[str]:
    grouped = _detect_extra_crisis_signals(text)
    hits: list[str] = []
    for bucket in ("self_harm", "domestic_violence_threat", "child_harm_or_abuse"):
        for item in grouped[bucket]:
            if item not in hits:
                hits.append(item)
    return hits


def _infer_writing_scene(raw_scene: str, text: str) -> str:
    scene = str(raw_scene or "").strip()
    if scene and scene != "其他":
        return scene
    for candidate_scene, keywords in SCENE_INFERENCE_KEYWORDS:
        if any(kw in text for kw in keywords):
            return candidate_scene
    return scene or "其他"


def _evaluate_writing_quality(text: str, scene: str) -> dict:
    cleaned = _strip_punctuation_and_space(text)
    char_count = len(cleaned)
    is_too_short = char_count < 12

    residual = cleaned
    for token in sorted(VAGUE_EMOTION_TOKENS + VAGUE_FILLER_TOKENS, key=len, reverse=True):
        residual = residual.replace(token, "")
    is_vague_only = len(residual) < 4

    if is_too_short or is_vague_only:
        if is_too_short and is_vague_only:
            reason = "short_and_vague"
        elif is_too_short:
            reason = "too_short"
        else:
            reason = "vague_emotion_only"
        followup = GENTLE_FOLLOWUP_BY_SCENE.get(scene, DEFAULT_GENTLE_FOLLOWUP)
        return {
            "needs_gentle_followup": True,
            "status": "gentle_followup",
            "reason": reason,
            "effective_char_count": char_count,
            "gentle_followup": followup,
        }

    return {
        "needs_gentle_followup": False,
        "status": "specific_enough",
        "reason": "concrete_record",
        "effective_char_count": char_count,
        "gentle_followup": "",
    }


def _match_assessment_rule(context: dict) -> dict | None:
    worksheet_id = str(context.get("worksheet_id") or "").strip()
    if not worksheet_id:
        return None
    dimension = str(context.get("dimension") or "").strip()
    level = str(context.get("level") or "").strip()
    profile_code = str(context.get("profile_code") or "").strip()

    rules = _safe_load_content(ASSESSMENT_TRAINING_MAP_FILE).get("rules") or []
    exact_dim: dict | None = None
    exact_profile: dict | None = None
    default_ws: dict | None = None

    for rule in rules:
        if not isinstance(rule, dict):
            continue
        cond = rule.get("trigger_condition") or {}
        if str(cond.get("worksheet_id") or "").strip() != worksheet_id:
            continue
        if dimension and str(cond.get("dimension") or "").strip() == dimension:
            if not level or str(cond.get("level") or "").strip() == level:
                exact_dim = rule
                break
        if profile_code and str(cond.get("profile_code") or "").strip() == profile_code:
            exact_profile = rule
        if not cond.get("dimension") and not cond.get("profile_code") and default_ws is None:
            default_ws = rule

    return exact_dim or exact_profile or default_ws


def _match_phrase_support(scene: str) -> dict | None:
    payload = _safe_load_content(PHRASE_LIBRARY_FILE)
    if not payload:
        return None
    action_tip = ""
    for item in payload.get("scenes") or []:
        if isinstance(item, dict) and str(item.get("scene") or "").strip() == scene:
            action_tip = str(item.get("action_tip") or "").strip()
            break
    phrase_item = next(
        (
            it
            for it in (payload.get("phrases") or [])
            if isinstance(it, dict) and str(it.get("scene") or "").strip() == scene and it.get("text")
        ),
        None,
    )
    if not action_tip and not phrase_item:
        return None
    return {
        "scene": scene,
        "phrase_id": str((phrase_item or {}).get("id") or "") or None,
        "text": str((phrase_item or {}).get("text") or "").strip(),
        "action_tip": action_tip,
    }


def _collect_context_text_parts(value, *, depth: int = 0) -> list[str]:
    if depth > 4:
        raise ValueError("补充上下文嵌套层级过深。")
    if value is None:
        return []
    if isinstance(value, str):
        return [value]
    if isinstance(value, (int, float, bool)):
        return [str(value)]
    if isinstance(value, dict):
        if len(value) > WRITING_FEEDBACK_MAX_CONTEXT_KEYS:
            raise ValueError("补充上下文字段数量过多。")
        parts: list[str] = []
        for k, v in value.items():
            if len(str(k)) > WRITING_FEEDBACK_MAX_SCENE_CHARS:
                raise ValueError("补充上下文字段名过长。")
            parts.extend(_collect_context_text_parts(v, depth=depth + 1))
        return parts
    if isinstance(value, (list, tuple)):
        if len(value) > WRITING_FEEDBACK_MAX_CONTEXT_KEYS:
            raise ValueError("补充上下文条目数量过多。")
        parts = []
        for item in value:
            parts.extend(_collect_context_text_parts(item, depth=depth + 1))
        return parts
    return [str(value)]


def _validate_writing_feedback_inputs(payload: dict) -> tuple[str, str, dict, str]:
    """校验写后反馈核心文本及辅助字段长度上限，防止超大载荷进入规则与正则计算。"""
    raw_text = payload.get("text")
    raw_text_str = "" if raw_text is None else str(raw_text)
    if len(raw_text_str) > WRITING_FEEDBACK_MAX_TEXT_CHARS:
        raise ValueError("单次书写内容请控制在 2000 字以内。")
    text = raw_text_str.strip()
    if not text:
        raise ValueError("请先写下一点此刻的片段或感受。")

    raw_scene = payload.get("scene")
    raw_scene_str = "" if raw_scene is None else str(raw_scene)
    if len(raw_scene_str) > WRITING_FEEDBACK_MAX_SCENE_CHARS:
        raise ValueError("场景名称请控制在 64 字以内。")
    scene_input = raw_scene_str.strip()

    raw_note = payload.get("note")
    top_note_str = "" if raw_note is None else str(raw_note)
    if len(top_note_str) > WRITING_FEEDBACK_MAX_CONTEXT_CHARS:
        raise ValueError("补充说明请控制在 500 字以内。")
    top_note_clean = top_note_str.strip()

    raw_context = payload.get("context")
    context_dict: dict = {}
    context_text_parts: list[str] = []
    if raw_context is None:
        context_note = ""
    elif isinstance(raw_context, str):
        if len(raw_context) > WRITING_FEEDBACK_MAX_CONTEXT_CHARS:
            raise ValueError("补充上下文请控制在 500 字以内。")
        context_note = raw_context.strip()
        context_text_parts = [raw_context]
    elif isinstance(raw_context, dict):
        context_dict = raw_context
        raw_ctx_note = raw_context.get("note")
        if raw_ctx_note is not None and len(str(raw_ctx_note)) > WRITING_FEEDBACK_MAX_CONTEXT_CHARS:
            raise ValueError("补充说明请控制在 500 字以内。")
        context_text_parts = _collect_context_text_parts(raw_context)
        if sum(len(part) for part in context_text_parts) > WRITING_FEEDBACK_MAX_CONTEXT_CHARS:
            raise ValueError("补充上下文请控制在 500 字以内。")
        context_note = "" if raw_ctx_note is None else str(raw_ctx_note).strip()
    else:
        raw_ctx_str = str(raw_context)
        if len(raw_ctx_str) > WRITING_FEEDBACK_MAX_CONTEXT_CHARS:
            raise ValueError("补充上下文请控制在 500 字以内。")
        raise ValueError("补充上下文格式不正确。")

    extra_top_text_len = sum(
        len(v.strip())
        for k, v in payload.items()
        if k not in {"text", "scene", "note", "context"} and isinstance(v, str)
    )
    # 合并所有文本字段总长校验（text + scene + note + context 及其他文本字段不得超过 2000 字）
    total_text_chars = (
        len(text)
        + len(scene_input)
        + len(top_note_clean)
        + sum(len(part.strip()) for part in context_text_parts)
        + extra_top_text_len
    )
    if total_text_chars > WRITING_FEEDBACK_MAX_TEXT_CHARS:
        raise ValueError("单次书写内容请控制在 2000 字以内。")

    aux_notes = "\n".join(part for part in (top_note_clean, context_note) if part)
    return text, scene_input, context_dict, aux_notes


def evaluate_writing_feedback(payload: dict) -> dict:
    """基于现有可审计 JSON 规则生成轻量写后温柔自检与三段式即时回应。

    规则来源：risk_keywords.json、feedback_rules.json、diary_training_map.json、
    assessment_training_map.json、phrase_library.json、parenting_perfectionism_grid.json。
    """
    if not isinstance(payload, dict):
        raise ValueError("请求体格式不正确。")

    text, scene_input, context_dict, context_text = _validate_writing_feedback_inputs(payload)

    mood_score = _parse_mood_score(payload.get("mood_score"))
    mood_intensity_label, mood_note = _describe_mood_intensity(mood_score)

    scene = _infer_writing_scene(scene_input, text)
    combined_for_risk = f"{text}\n{context_text}".strip()

    # 1. 危机硬拦截（自伤/轻生、失控伤童/体罚虐待、家暴与即时人身安全威胁优先切安全指引；暴力动词明确否定/克制前缀且无实际伤害时豁免）
    risk_result = check_text_risk(combined_for_risk, source="writing_feedback")
    has_actual_harm = _has_actual_occurred_harm(combined_for_risk)
    matched_risk_cats = risk_result.get("matched_categories") or []
    active_risk_high_cats: list[dict] = []
    for cat in matched_risk_cats:
        if not isinstance(cat, dict) or cat.get("risk_level") != "high":
            continue
        cat_id = str(cat.get("id") or "")
        if cat_id in {"harm_to_others", "abuse_or_safety_threat"} and not has_actual_harm:
            matched_kws = [str(kw) for kw in (cat.get("matched_keywords") or []) if kw]
            if matched_kws and _all_keyword_occurrences_restraint_negated(combined_for_risk, matched_kws):
                continue
        active_risk_high_cats.append(cat)

    extra_crisis_grouped = _detect_extra_crisis_signals(combined_for_risk)
    extra_harm_hits: list[str] = []
    for bucket in ("self_harm", "domestic_violence_threat", "child_harm_or_abuse"):
        for item in extra_crisis_grouped[bucket]:
            if item not in extra_harm_hits:
                extra_harm_hits.append(item)

    has_active_risk_crisis = bool(active_risk_high_cats) or (
        not matched_risk_cats
        and (
            risk_result.get("risk_level") == "high"
            or risk_result.get("allow_auto_feedback") is False
            or risk_result.get("safety_route") == "urgent_human_review"
        )
    )
    is_crisis = has_active_risk_crisis or bool(extra_harm_hits)

    if is_crisis:
        if active_risk_high_cats:
            category_id = str(active_risk_high_cats[0].get("id") or "high_risk_signal")
            rule_source = "risk_keywords.json"
            safe_msg = str(
                active_risk_high_cats[0].get("safe_response")
                or risk_result.get("safe_response")
                or ""
            ).strip()
        elif extra_crisis_grouped["self_harm"]:
            category_id = "self_harm_signal"
            rule_source = "writing_safety_guard"
            safe_msg = (
                "感受到此刻的压力和痛苦已经非常沉重。请立刻暂停独自承受、远离危险环境与物品，"
                "并第一时间联系身边可信任的人或拨打全国统一心理援助热线 12356 / 紧急电话 120、110。"
            )
        elif extra_crisis_grouped["domestic_violence_threat"]:
            category_id = "domestic_violence_or_threat"
            rule_source = "writing_safety_guard"
            safe_msg = (
                "如果此刻存在家庭暴力或即时人身安全威胁，请立刻优先撤离到安全地点并保护自己和孩子，"
                "第一时间拨打 110 报警、120 急救，或联系全国妇联妇女维权公益服务热线 12338 与心理援助热线 12356。"
            )
        else:
            category_id = "out_of_control_harm"
            rule_source = "writing_safety_guard"
            safe_msg = (
                "感受到此刻情绪已经紧绷到可能造成伤害的边缘。请立刻离开当前冲突房间、先确保你和孩子都在安全空间，"
                "并第一时间联系身边可信任的家人或专业支持，不要独自硬扛。"
            )
        if not safe_msg:
            safe_msg = (
                "如果你或身边的人此刻面临伤害自己或他人的危险，请立刻停止独自承受，优先保障人身安全并联系紧急支持。"
            )

        safety_guidance = {
            "title": "此刻先暂停记录，安全放在第一位",
            "message": safe_msg,
            "hotlines": [
                {"name": "全国统一心理援助热线", "number": "12356"},
                {"name": "全国妇联妇女维权公益服务热线", "number": "12338"},
                {"name": "紧急报警", "number": "110"},
                {"name": "医疗急救", "number": "120"},
            ],
            "immediate_steps": [
                "先把手机放稳、暂时离开当前冲突房间或远离可能造成伤害的物品，确保你和孩子都在安全位置。",
                "立刻给身边一位可信任的家人/朋友打电话搭把手，或拨打全国统一心理援助热线 12356、全国妇联妇女维权公益服务热线 12338、紧急报警 110 / 医疗急救 120。",
            ],
            "emergency_routes": [
                "/pages/emergency-guide/index",
                "/pages/emergency-resources/index",
            ],
        }
        mirror = "看到你写下的这些话，能感受到此刻的压力已经非常沉重，甚至让人快要扛不住。"
        pattern = "当出现可能伤害自己、孩子或他人以及现实安全威胁的信号时，此刻最重要的不是分析原因或做普通练习，而是立刻护住安全。"
        micro_step = (
            "现在先暂停写作业或复盘：立刻退开一步到安全空间，联系可信任的家人搭把手，"
            "或直接拨打全国统一心理援助热线 12356、全国妇联妇女维权公益服务热线 12338（紧急情况拨打 110 / 120）。"
        )
        matched_rule_id = f"crisis_intercept:{category_id}"
        cleaned_len = len(_strip_punctuation_and_space(text))
        return {
            "scene": scene,
            "mood_score": mood_score,
            "mood_intensity_label": mood_intensity_label,
            "crisis_intercept": True,
            "safety_guidance": safety_guidance,
            "quality_check": {
                "needs_gentle_followup": False,
                "status": "crisis_intercept",
                "reason": "crisis_intercept",
                "effective_char_count": cleaned_len,
                "gentle_followup": "",
            },
            "response": {
                "mirror": mirror,
                "pattern": pattern,
                "micro_step": micro_step,
            },
            "mirror": mirror,
            "pattern": pattern,
            "micro_step": micro_step,
            "matched_rule_id": matched_rule_id,
            "matched_rule_source": rule_source,
            "recommended_card_ids": [],
            "suggested_phrase": None,
            "audit": {
                "matched_rule_id": matched_rule_id,
                "matched_rule_source": rule_source,
                "feedback_rule_ids": [],
                "assessment_rule_id": None,
                "perfectionism_cell_id": None,
                "phrase_scene": None,
                "phrase_id": None,
                "risk_level": "high",
                "safety_route": risk_result.get("safety_route") or "urgent_human_review",
                "extra_harm_keywords": extra_harm_hits,
            },
            "boundary_notice": WRITING_CRISIS_BOUNDARY_NOTICE,
        }

    # 2. 轻量作业质量温柔自检（绝不打低分）
    quality_check = _evaluate_writing_quality(text, scene)

    # 3. 依据现有可审计 JSON 规则匹配三段式即时回应
    feedback_rules_payload = _safe_load_content(FEEDBACK_RULES_FILE)
    matched_fb_rules = [
        rule
        for rule in (feedback_rules_payload.get("rules") or [])
        if isinstance(rule, dict)
        and any(kw and kw in text for kw in (rule.get("match_keywords") or []))
    ]
    matched_fb_ids = [str(r.get("id") or "") for r in matched_fb_rules if r.get("id")]

    diary_rules = [
        rule
        for rule in (_safe_load_content(DIARY_TRAINING_MAP_FILE).get("rules") or [])
        if isinstance(rule, dict)
    ]
    diary_by_id = {str(r.get("rule_id") or ""): r for r in diary_rules if r.get("rule_id")}

    # 安全养育完美主义关键词规则与九宫格映射（受临床审校环境门禁约束）
    preview_allowed = allow_pending_clinical_preview()
    grid_payload = _safe_load_content(PERFECTIONISM_GRID_FILE)
    grid_is_pending = is_pending_clinical_item(grid_payload)
    grid_allowed = bool(grid_payload) and (preview_allowed or not grid_is_pending)

    pp_rule_id: str | None = None
    pp_cell_id: str | None = None
    for target_rule_id, cell_id, keywords in PERFECTIONISM_KEYWORD_RULES:
        if any(kw in text for kw in keywords):
            pp_rule_id = target_rule_id
            pp_cell_id = cell_id if grid_allowed else None
            if scene == "其他":
                scene = "养育完美主义"
            break

    pp_cell_note = ""
    if pp_cell_id and grid_allowed:
        for cell in grid_payload.get("cells") or []:
            if isinstance(cell, dict) and cell.get("id") == pp_cell_id:
                pp_cell_note = str(cell.get("normalized_note") or "").strip()
                break

    # 在 diary_training_map.json 中择优匹配
    matched_diary_rule: dict | None = None
    is_specific_diary_match = False

    if pp_rule_id and pp_rule_id in diary_by_id:
        matched_diary_rule = diary_by_id[pp_rule_id]
        is_specific_diary_match = True
    elif matched_fb_ids:
        # 优先匹配 scene + feedback_rule_id（如养育完美主义专属规则）
        for rule in diary_rules:
            cond = rule.get("trigger_condition") or {}
            if cond.get("feedback_rule_id") in matched_fb_ids and str(cond.get("scene") or "").strip() == scene:
                matched_diary_rule = rule
                is_specific_diary_match = True
                break
        if matched_diary_rule is None:
            for rule in diary_rules:
                cond = rule.get("trigger_condition") or {}
                if cond.get("feedback_rule_id") in matched_fb_ids and not cond.get("scene"):
                    matched_diary_rule = rule
                    is_specific_diary_match = True
                    break

    if matched_diary_rule is None:
        for rule in diary_rules:
            cond = rule.get("trigger_condition") or {}
            if str(cond.get("scene") or "").strip() == scene and not cond.get("feedback_rule_id"):
                matched_diary_rule = rule
                break

    if matched_diary_rule is None:
        matched_diary_rule = diary_by_id.get("diary_scene_fallback_other")

    # 若 context 携带测评量表信息，联动 assessment_training_map.json
    matched_assessment_rule = _match_assessment_rule(context_dict)

    # 决定主溯源规则（具体行为/完美主义关键词 > 测评量表规则 > 场景兜底规则）
    if is_specific_diary_match and matched_diary_rule is not None:
        primary_rule = matched_diary_rule
        matched_rule_id = str(primary_rule.get("rule_id") or "")
        matched_rule_source = (
            PERFECTIONISM_GRID_FILE if (pp_rule_id and pp_cell_id and grid_allowed) else DIARY_TRAINING_MAP_FILE
        )
    elif matched_assessment_rule is not None:
        primary_rule = matched_assessment_rule
        matched_rule_id = str(primary_rule.get("rule_id") or "")
        matched_rule_source = ASSESSMENT_TRAINING_MAP_FILE
    elif matched_diary_rule is not None:
        primary_rule = matched_diary_rule
        matched_rule_id = str(primary_rule.get("rule_id") or "")
        matched_rule_source = DIARY_TRAINING_MAP_FILE
    else:
        primary_rule = {}
        matched_rule_id = "writing_general_support"
        matched_rule_source = FEEDBACK_RULES_FILE

    phrase_support = _match_phrase_support(scene)
    excerpt = _extract_writing_excerpt(text)

    # 段 1：mirror（看见原话；5-7 分含 6 分采用“明显紧绷/情绪上涌”等中性准确描述）
    if quality_check["needs_gentle_followup"]:
        mirror = (
            f"你写下了“{excerpt}”，哪怕此刻只有短短几个字，能停下来把感受落成文字就已经很不容易。{mood_note}"
        ).strip()
    else:
        mirror = (
            f"看到你写到“{excerpt}”，在「{scene}」这一幕里承受着不小的拉扯，还愿意停下来记下来，这份觉察本身就很难得。{mood_note}"
        ).strip()

    # 段 2：pattern（悄悄发力的地方）
    primary_reason = str(primary_rule.get("reason") or "").strip()
    fb_explanation = str(matched_fb_rules[0].get("explanation") or "").strip() if matched_fb_rules else ""
    if pp_cell_note:
        pattern = f"这里悄悄在发力的，常常是一份想把孩子照顾好的用心被拉得太紧：{pp_cell_note}"
    elif primary_reason:
        pattern = f"这里悄悄在发力的地方是：{primary_reason}"
    elif fb_explanation:
        pattern = f"这里悄悄在发力的线索是：{fb_explanation}"
    else:
        pattern = "这里悄悄在发力的，往往是疲惫和担心叠在一起，让大脑自动切进了“赶紧解决、不能出错”的紧绷模式。"

    # 段 3：micro_step（今晚可试的一小步）
    suggestion = str(primary_rule.get("today_suggestion") or "").strip()
    alt_resp = str(matched_fb_rules[0].get("alternative_response") or "").strip() if matched_fb_rules else ""
    step_parts: list[str] = []
    if suggestion:
        step_parts.append(suggestion)
    elif alt_resp:
        step_parts.append(alt_resp)
    else:
        step_parts.append("今晚先不做大改动，挑一个 3 分钟内能完成的小停顿，先照顾好自己的呼吸。")

    if phrase_support:
        if phrase_support.get("action_tip"):
            step_parts.append(f"落地动作提示：{phrase_support['action_tip']}")
        elif phrase_support.get("text"):
            step_parts.append(f"手边可直接借用的一句话：{phrase_support['text']}")
    micro_step = " ".join(step_parts)

    training_cards_by_id = {
        str(card.get("id")): card
        for card in (_safe_load_content("training_cards.json").get("cards") or [])
        if isinstance(card, dict) and card.get("id")
    }
    raw_recommended_card_ids = [
        str(cid) for cid in (primary_rule.get("recommended_card_ids") or []) if cid
    ]
    recommended_card_ids: list[str] = []
    used_pending_card = False
    for cid in raw_recommended_card_ids:
        card_meta = training_cards_by_id.get(cid)
        if is_pending_clinical_item(card_meta):
            if not preview_allowed:
                continue
            used_pending_card = True
        recommended_card_ids.append(cid)
        if len(recommended_card_ids) >= 3:
            break

    uses_clinical_preview = bool(preview_allowed and ((pp_cell_id and grid_is_pending) or used_pending_card))

    remaining_medium_cats = [
        cat for cat in matched_risk_cats if isinstance(cat, dict) and cat.get("risk_level") == "medium"
    ]
    if risk_result.get("risk_level") == "high" and not has_active_risk_crisis:
        effective_audit_risk = "medium" if remaining_medium_cats else "low"
        effective_audit_route = "human_review" if remaining_medium_cats else "standard"
    else:
        effective_audit_risk = risk_result.get("risk_level") or "low"
        effective_audit_route = risk_result.get("safety_route") or "standard"

    return {
        "scene": scene,
        "mood_score": mood_score,
        "mood_intensity_label": mood_intensity_label,
        "crisis_intercept": False,
        "safety_guidance": None,
        "is_clinical_preview": uses_clinical_preview,
        "preview_banner": CLINICAL_PREVIEW_BANNER if uses_clinical_preview else "",
        "quality_check": quality_check,
        "response": {
            "mirror": mirror,
            "pattern": pattern,
            "micro_step": micro_step,
        },
        "mirror": mirror,
        "pattern": pattern,
        "micro_step": micro_step,
        "matched_rule_id": matched_rule_id,
        "matched_rule_source": matched_rule_source,
        "recommended_card_ids": recommended_card_ids,
        "suggested_phrase": (
            {
                "text": phrase_support["text"],
                "action_tip": phrase_support["action_tip"],
            }
            if phrase_support
            else None
        ),
        "audit": {
            "matched_rule_id": matched_rule_id,
            "matched_rule_source": matched_rule_source,
            "feedback_rule_ids": matched_fb_ids,
            "assessment_rule_id": str((matched_assessment_rule or {}).get("rule_id") or "") or None,
            "perfectionism_cell_id": pp_cell_id,
            "phrase_scene": (phrase_support or {}).get("scene"),
            "phrase_id": (phrase_support or {}).get("phrase_id"),
            "risk_level": effective_audit_risk,
            "safety_route": effective_audit_route,
        },
        "boundary_notice": WRITING_FEEDBACK_BOUNDARY_NOTICE,
    }


def get_next_steps(content_id: str, risk_level: str | None = None) -> list[dict]:
    """只返回已发布的条目；risk_level 为 high 时返回空列表，由页面显示求助入口。"""
    if str(risk_level or "").strip().lower() == "high":
        return []
    parse_content_id(content_id)
    published = _published_items(load_content_map())
    item = published.get(str(content_id))
    if item is None:
        return []
    next_ids = item.get("next") or []
    if not isinstance(next_ids, list):
        return []
    external = _external_published_targets()
    result = []
    for next_id in next_ids:
        key = str(next_id)
        target = published.get(key) or external.get(key)
        if target is None:
            continue
        try:
            target_type, _ = parse_content_id(key)
        except ValueError:
            continue
        result.append(
            {
                "id": key,
                "type": target_type,
                "title": target.get("title") or key,
            }
        )
    return result


def validate_references(payload: dict | None = None) -> list[str]:
    """返回问题列表：编号不存在、缺少下一步、出现绕圈。空列表表示通过。"""
    payload = payload if payload is not None else load_content_map()
    items = [item for item in payload.get("items", []) if isinstance(item, dict)]
    problems: list[str] = []
    ids: set[str] = set()
    for item in items:
        content_id = str(item.get("id") or "").strip()
        try:
            content_type, _ = parse_content_id(content_id)
        except ValueError as exc:
            problems.append(f"编号格式不正确：{content_id or '<空>'}（{exc}）")
            continue
        if item.get("type") != content_type:
            problems.append(f"类型与编号不一致：{content_id}")
        if content_id in ids:
            problems.append(f"编号重复：{content_id}")
        ids.add(content_id)

    external = _external_published_targets()
    graph: dict[str, list[str]] = {}
    for item in items:
        content_id = str(item.get("id") or "").strip()
        if content_id not in ids:
            continue
        next_ids = item.get("next")
        if not isinstance(next_ids, list) or not next_ids:
            problems.append(f"缺少下一步：{content_id}")
            continue
        graph[content_id] = []
        for next_id in next_ids:
            next_id = str(next_id)
            try:
                parse_content_id(next_id)
            except ValueError:
                problems.append(f"下一步编号格式不正确：{content_id} → {next_id}")
                continue
            if next_id in ids:
                graph[content_id].append(next_id)
            elif next_id in external:
                continue
            else:
                problems.append(f"下一步不存在：{content_id} → {next_id}")
                continue

    visiting: set[str] = set()
    visited: set[str] = set()

    def walk(node: str) -> None:
        if node in visiting:
            problems.append(f"出现绕圈：{node}")
            return
        if node in visited:
            return
        visiting.add(node)
        for target in graph.get(node, []):
            walk(target)
        visiting.discard(node)
        visited.add(node)

    for node in graph:
        walk(node)
    return sorted(set(problems))
