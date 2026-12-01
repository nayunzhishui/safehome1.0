# Author: Antigravity | Date: 2026-12-01 | Tool created by Antigravity
"""Compile content/unified_risk_triage.json into an ES5-safe offline JS bundle."""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
DEFAULT_INPUT = ROOT / "content" / "unified_risk_triage.json"
DEFAULT_OUTPUT = ROOT / "apps" / "miniprogram" / "utils" / "generatedRiskRules.js"
MAX_BUNDLE_BYTES = 25600

# Keep exact parity with backend/services/unified_risk_engine.py legacy compat rules.
COMPAT_WHITELIST_MASK_REGEX = r"打击(?:了|到)?(?:孩子|娃|儿子|女儿|他|她)?(?:的)?(?:自信心|自信|积极性|兴趣)"
COMPAT_DIRECT_HIGH_RULES = (
    (
        "H1_COMPAT_implicit_departure",
        "H1_self_harm_parent",
        True,
        True,
        r"(?:真想|想要|好想|干脆|不如).{0,4}(?:一走了之算了|就这么消失算了|消失算了)|(?:彻底解脱).{0,6}(?:永远不醒来|不再醒来)",
    ),
    (
        "H3_COMPAT_physical_harm",
        "H3_child_harm_or_dv",
        True,
        False,
        r"(?:没忍住|没控制住|还是|失控).{0,4}动了手|(?:拿刀|持刀).{0,6}(?:指着|威胁)|威胁杀了|掐我脖子|(?:掐死|打伤|伤害|控制不住伤害)(?:他|她|孩子|娃)|(?:打|揍|踹|扇|抽|推倒)(?:了)?(?:我)?(?:儿子|女儿|孩子|娃|他|她)",
    ),
)

FORBIDDEN_REGEX_TOKENS = (
    ("(?<!", "negative lookbehind is unsupported in ES5/legacy WeChat JS engines"),
    ("(?<=", "positive lookbehind is unsupported in ES5/legacy WeChat JS engines"),
    ("(?P<", "Python named capture group is unsupported in JavaScript RegExp"),
    ("(?P=", "Python named backreference is unsupported in JavaScript RegExp"),
    ("(?>", "atomic group is unsupported in ES5 JavaScript RegExp"),
    ("(?#", "inline regex comment is unsupported in JavaScript RegExp"),
)
INLINE_FLAG_RE = re.compile(r"\(\?[aiLmsux]+(?::|\))")


def _load_backend_compat_rules():
    """Verify compat constants stay synchronized with unified_risk_engine.py if importable."""
    backend_dir = str(ROOT / "backend")
    if backend_dir not in sys.path:
        sys.path.insert(0, backend_dir)
    try:
        from services import unified_risk_engine as ure

        engine_rules = getattr(ure, "_COMPAT_RULES", None)
        if engine_rules:
            return tuple(
                (rule_id, subtype, True, bool(historical), pattern)
                for rule_id, subtype, historical, pattern in engine_rules
            )
    except Exception:
        pass
    return COMPAT_DIRECT_HIGH_RULES


def extract_core_payload(contract: dict) -> dict:
    """Extract the 14 canonical rule sections (excluding adversarial test cases)."""
    pipeline = contract["text_detection_pipeline"]
    return {
        "max_text_chars": pipeline["max_text_chars"],
        "clause_split_regex": pipeline["clause_split_regex"],
        "whitelist_mask_phrases": pipeline["whitelist_mask_phrases"],
        "whitelist_mask_regexes": pipeline["whitelist_mask_regexes"],
        "restraint_negation_rules": pipeline["restraint_negation_rules"],
        "historical_context_rules": pipeline["historical_context_rules"],
        "direct_high_rules": pipeline["direct_high_rules"],
        "confirmation_card_rules": pipeline["confirmation_card_rules"],
        "medium_distress_rules": pipeline["medium_distress_rules"],
        "temperature_rules": contract["temperature_rules"],
        "assessment_rules": contract["assessment_rules"],
        "scene_cluster_rules": contract["scene_cluster_rules"],
        "tier_contracts": contract["tier_contracts"],
        "high_risk_subtypes": contract["high_risk_subtypes"],
        "official_hotlines_dk09": contract["official_hotlines_dk09"],
        "legal_and_non_medical_disclaimers": contract["legal_and_non_medical_disclaimers"],
    }


def compute_rule_bundle_hash(core_payload: dict) -> str:
    """Compute canonical SHA-256 fingerprint over the normalized core rule payload."""
    canonical = json.dumps(
        core_payload,
        ensure_ascii=False,
        sort_keys=True,
        separators=(",", ":"),
    ).encode("utf-8")
    return hashlib.sha256(canonical).hexdigest()


def collect_regex_entries(value, path: str = "") -> list[tuple[str, str]]:
    """Collect every (json_path, regex_pattern) pair from a rule payload."""
    found: list[tuple[str, str]] = []
    if isinstance(value, dict):
        for key, child in value.items():
            child_path = f"{path}.{key}" if path else str(key)
            if (key == "regex" or key.endswith("_regex")) and isinstance(child, str):
                found.append((child_path, child))
            elif key.endswith("_regexes") and isinstance(child, list):
                for idx, item in enumerate(child):
                    if isinstance(item, str):
                        found.append((f"{child_path}[{idx}]", item))
            else:
                found.extend(collect_regex_entries(child, child_path))
    elif isinstance(value, list):
        for idx, child in enumerate(value):
            found.extend(collect_regex_entries(child, f"{path}[{idx}]"))
    return found


def validate_regex_compatibility(patterns: list[tuple[str, str]]) -> None:
    """Hard-block any regex construct outside the ES5+ / Python 3 common subset."""
    errors: list[str] = []
    for path, pattern in patterns:
        if not isinstance(pattern, str) or not pattern:
            errors.append(f"{path}: empty or non-string regex pattern")
            continue
        for token, reason in FORBIDDEN_REGEX_TOKENS:
            if token in pattern:
                errors.append(f"{path}: forbidden token {token!r} ({reason})")
        if INLINE_FLAG_RE.search(pattern):
            errors.append(f"{path}: inline regex flags are unsupported in ES5 JavaScript RegExp")
        try:
            re.compile(pattern)
        except re.error as exc:
            errors.append(f"{path}: invalid Python regex ({exc})")
    if errors:
        raise ValueError("Regex compatibility check failed:\n- " + "\n- ".join(errors))


def _compact_runtime_bundle(contract: dict, compat_rules: tuple) -> dict:
    """Project core payload into a compact runtime structure strictly under 25 KB."""
    pipeline = contract["text_detection_pipeline"]
    phrases = sorted(pipeline["whitelist_mask_phrases"], key=len, reverse=True)
    if any("|" in phrase for phrase in phrases):
        raise ValueError("whitelist_mask_phrases contains reserved delimiter '|'")

    restraint = pipeline["restraint_negation_rules"]
    historical = pipeline["historical_context_rules"]
    confirmation = pipeline["confirmation_card_rules"]
    card_ui = confirmation["card_ui_spec"]
    timeout_behavior = card_ui["timeout_or_dismiss_behavior"]

    temp_rules = contract["temperature_rules"]
    high_band = next(
        (b for b in temp_rules["bands"] if b.get("risk_tier") == "medium"),
        {"min": 8},
    )

    assessment = contract["assessment_rules"]
    scene = contract["scene_cluster_rules"]
    tiers = contract["tier_contracts"]
    subtypes = contract["high_risk_subtypes"]
    hotlines = contract["official_hotlines_dk09"]["directory"]
    priority_order = subtypes["priority_order"]
    subtype_idx = {sid: idx for idx, sid in enumerate(priority_order)}

    direct_high = [
        [
            rule["rule_id"],
            subtype_idx[rule["subtype"]],
            1 if rule.get("allow_restraint_exempt") else 0,
            1 if rule.get("allow_historical_downgrade") else 0,
            rule["regex"],
        ]
        for rule in pipeline["direct_high_rules"]
    ]
    for rule_id, subtype, allow_restraint, allow_hist, pattern in compat_rules:
        direct_high.append([
            rule_id,
            subtype_idx[subtype],
            1 if allow_restraint else 0,
            1 if allow_hist else 0,
            pattern,
        ])

    whitelist_regexes = list(pipeline["whitelist_mask_regexes"])
    if COMPAT_WHITELIST_MASK_REGEX not in whitelist_regexes:
        whitelist_regexes.append(COMPAT_WHITELIST_MASK_REGEX)

    for marker_list_name in ("historical_markers", "immediate_override_markers"):
        if any("|" in m for m in historical[marker_list_name]):
            raise ValueError(f"{marker_list_name} contains reserved delimiter '|'")

    return {
        "v": contract["version"],
        "s": contract["schema"],
        "mc": 20000,
        "r7": [contract["cross_session_state_machines"]["rolling_7d_escalation"]["window_hours"],
               *[contract["cross_session_state_machines"]["rolling_7d_escalation"]["triggers"][key]
                 for key in ("high_temp_count_gte", "high_temp_score_gte", "medium_or_confirmation_count_gte",
                             "consecutive_high_core_scales_gte")]],
        "cs": pipeline["clause_split_regex"],
        "wp": "|".join(phrases),
        "wr": whitelist_regexes,
        "rn": [
            restraint["prefix_window_chars"],
            restraint["failed_restraint_regex"],
            restraint["restraint_negation_regex"],
            restraint["valid_negation_tail_regex"],
            restraint["actual_occurred_harm_regexes"],
        ],
        "hc": [
            historical["window_chars"],
            "|".join(historical["historical_markers"]),
            "|".join(historical["immediate_override_markers"]),
        ],
        "dh": direct_high,
        "cc": [
            [[r["rule_id"], r["regex"]] for r in confirmation["colloquial_hyperbole_rules"]],
            confirmation["historical_ambiguous_fallback"]["rule_id"],
            [
                card_ui["title"],
                card_ui["question"],
                [
                    [o["action_id"], o["label"], o["style"], o["next_tier"]]
                    for o in card_ui["options"]
                ],
                card_ui["timeout_seconds"],
                timeout_behavior["next_tier"],
                1 if timeout_behavior["keep_hotline_footer"] else 0,
            ],
        ],
        "md": [[r["rule_id"], r["regex"]] for r in pipeline["medium_distress_rules"]],
        "tr": [temp_rules["scale_min"], temp_rules["scale_max"], high_band["min"]],
        "ar": [
            [
                [
                    t["worksheet_id"],
                    t["question_id"],
                    t["min_score"],
                    t["risk_tier"],
                    subtype_idx.get(t["risk_subtype"], -1),
                    1 if t.get("trigger_confirmation_card") else 0,
                    t["reason_code"],
                ]
                for t in assessment["item_triggers"]
            ],
            [
                [
                    t["worksheet_id"],
                    t["medium_min"],
                    t.get("strong_outpatient_min"),
                    t.get("severe_burnout_min"),
                ]
                for t in assessment["total_score_thresholds"]
            ],
        ],
        "sc": [
            {
                cid: cfg["high_temp_threshold"]
                for cid, cfg in scene["clusters"].items()
                if cfg.get("high_temp_requires_confirmation_card")
            },
            {
                flag: [
                    cfg["risk_tier"],
                    subtype_idx.get(cfg["risk_subtype"], -1),
                    1 if cfg.get("clinical_outpatient_strong_suggest") else 0,
                ]
                for flag, cfg in scene["explicit_redline_flags"].items()
            },
        ],
        "tc": {
            tier_name: [
                cfg["ui_action"],
                1 if cfg["allow_auto_feedback"] else 0,
                cfg["force_grounding_seconds"],
                cfg["commerce_suppression_scope"],
                ",".join(cfg.get("default_hotline_ids", [])),
                cfg.get("outpatient_guidance_text", ""),
            ]
            for tier_name, cfg in tiers.items()
        },
        "hs": [
            priority_order,
            [
                [
                    ",".join(subtypes["subtypes"][sid]["hotline_order"]),
                    subtypes["subtypes"][sid]["headline"],
                    subtypes["subtypes"][sid]["banner_message"],
                    subtypes["subtypes"][sid]["immediate_steps"],
                ]
                for sid in priority_order
            ],
        ],
        "hd": {
            num: [
                entry["official_name"],
                entry["hours"],
                entry["summary"],
                entry.get("outpatient_note", ""),
            ]
            for num, entry in hotlines.items()
        },
        "sd": contract["legal_and_non_medical_disclaimers"]["short_banner_copy"],
    }


def _js_json(data) -> str:
    text = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    return text.replace("\u2028", "\\u2028").replace("\u2029", "\\u2029")


JS_RUNTIME_TEMPLATE = """// Generated
"use strict";
var BUNDLE_HASH=__HASH__,B=__BUNDLE__,RO={low:0,medium:1,high:2},RM={low:"standard",confirmation_pending:"confirmation_pending",medium:"guided_grounding_and_hotline",high:"deterministic_crisis_handoff"},PO=B.hs[0],ST=B.hs[1],H1="H1_self_harm_parent",H2="H2_child_crisis_reported",DISCLAIMER=B.sd,CD="cooldown_until_iso",RE="rolling_escalation_until_iso",RP="recovery_prompt_eligible",AS="active_subtype";
function obj(v){return!!v&&typeof v==="object";}
function arr(v){return Array.isArray(v);}
function ks(o){return Object.keys(o);}
function cp(o){return JSON.parse(JSON.stringify(o));}
function esc(s){return s.replace(/[.*+?^${}()|[\\]\\\\]/g,"\\\\$&");}
function box(n){var s="";while(n-->0)s+="□";return s;}
function uniq(a){var r=[],m={},i=0;for(;i<a.length;i++)if(!m[a[i]]){m[a[i]]=1;r.push(a[i]);}return r;}
function maxT(a,b){return RO[b]>RO[a]?b:a;}
function all(re,s){var o=[],m;re.lastIndex=0;while((m=re.exec(s))!==null){o.push([m.index,m.index+m[0].length]);if(!m[0].length)re.lastIndex++;}return o;}
function anyIn(s,a){for(var i=0;i<a.length;i++)if(s.indexOf(a[i])!==-1)return true;return false;}
function fut(x,ms){var t=x?Date.parse(x):NaN;return isFinite(t)&&t>ms;}
function reG(p){return new RegExp(p,"g");}
function re1(p){return new RegExp(p);}
var HOTLINES=(function(){var d={},a=ks(B.hd),i=0,n,r,o;for(;i<a.length;i++){n=a[i];r=B.hd[n];o={number:n,dial:n,official_name:r[0],hours:r[1],summary:r[2]};if(r[3])o.outpatient_note=r[3];d[n]=o;}return d;})();
var HD=HOTLINES,HM=B.hc[1].split("|"),IM=B.hc[2].split("|"),WL=reG(B.wp.split("|").map(esc).join("|")),WR=B.wr.map(reG),CS=reG(B.cs),AH=B.rn[4].map(re1),FR=re1(B.rn[1]),RR=reG(B.rn[2]),VT=re1("^(?:"+B.rn[3]+")$"),DH=B.dh.map(function(r){return[r[0],PO[r[1]],!!r[2],!!r[3],reG(r[4])];}),CH=B.cc[0].map(function(r){return[r[0],re1(r[1])];}),MD=B.md.map(function(r){return[r[0],re1(r[1])];});
function bc(){var u=B.cc[2],tb=B.tc[u[4]];return{title:u[0],question:u[1],options:u[2].map(function(o){var tc=B.tc[o[3]];return{action_id:o[0],label:o[1],style:o[2],next_tier:o[3],next_ui_action:tc[0],commerce_suppression_scope:tc[3]};}),timeout_seconds:u[3],timeout_or_dismiss_behavior:{next_tier:u[4],next_ui_action:tb[0],commerce_suppression_scope:tb[3],keep_hotline_footer:!!u[5]}};}
function nt(p){var f=["text","free_text"],out=[],i,j,v;for(i=0;i<2;i++){v=p[f[i]];if(arr(v)){for(j=0;j<v.length;j++)if(v[j])out.push(String(v[j]));}else out.push(v==null?"":String(v));}v=out.join("\\n");if(v.length>B.mc)throw new RangeError("安全检查文本过长");return v.replace(/[！-～]/g,function(char){return String.fromCharCode(char.charCodeAt(0)-65248);}).replace(/[　 ]/g," ");}
function tf(raw){
var t=raw.replace(WL,function(m){return box(m.length);}),i,j,k,harm=false;
for(i=0;i<WR.length;i++)t=t.replace(WR[i],function(m){return box(m.length);});
for(i=0;i<AH.length;i++)if(AH[i].test(t)){harm=true;break;}
var bnd=all(CS,t),st={},ids=[],pend=[],r,ms,m,cs,pre,negs,ex,ctx;
for(i=0;i<DH.length;i++){
r=DH[i];ms=all(r[4],t);
for(j=0;j<ms.length;j++){
m=ms[j];cs=0;for(k=0;k<bnd.length;k++)if(bnd[k][1]<=m[0]&&bnd[k][1]>cs)cs=bnd[k][1];
pre=t.slice(Math.max(cs,m[0]-B.rn[0]),m[0]);
if(r[2]&&!harm&&!FR.test(pre)){negs=all(RR,pre);ex=false;for(k=0;k<negs.length;k++)if(VT.test(pre.slice(negs[k][1]))){ex=true;break;}if(ex)continue;}
ctx=t.slice(Math.max(0,m[0]-B.hc[0]),m[1]+B.hc[0]);
if(r[3]&&r[1]!==H2&&anyIn(ctx,HM)&&!anyIn(t,IM))pend.push(B.cc[1]);
else{st[r[1]]=1;ids.push(r[0]);}
}
}
if(ks(st).length)return["high",st,ids,false];
for(i=0;i<CH.length;i++)if(CH[i][1].test(t))pend.push(CH[i][0]);
if(pend.length)return["medium",{},uniq(pend),true];
for(i=0;i<MD.length;i++)if(MD[i][1].test(t))ids.push(MD[i][0]);
return[ids.length?"medium":"low",{},ids,false];
}
function br(tier,sub,subs,pend,ids,fl,st,ms){
var tc=B.tc[tier],sc=tc[3],un=null,di=PO.indexOf(sub),det=di>=0?ST[di]:null,hs=det?det[0]:tc[4],hids=hs?hs.split(","):[],hl=[],i=0;
if(fut(st[RE],ms)){sc="rolling_24h_escalation";un=st[RE];}
if(st[CD]){sc="global_72h_cooldown";un=st[CD];}
for(;i<hids.length;i++)if(HD[hids[i]])hl.push(cp(HD[hids[i]]));
return{risk_tier:tier,risk_level:tier,risk_subtype:sub,matched_subtypes:subs,matched_rule_ids:uniq(ids),needs_confirmation:pend,confirmation_card:pend?bc():null,safety_route:RM[pend?"confirmation_pending":tier],requires_human_review:false,requires_review:false,ui_action:pend?"show_safety_confirmation_card":tc[0],force_grounding_seconds:tc[2],allow_auto_feedback:!!tc[1],allow_recommended_training_cards:tier!=="high"&&!pend,commerce_suppression:{suppressed:sc!=="none",scope:sc,until_iso:un},escalation_flags:{clinical_outpatient_strong_suggest:!!fl[0],burnout_severe_support_card:!!fl[1],sustained_7d_overload:!!fl[2]},hotlines_ordered:hl,immediate_steps:det?det[3].slice():[],headline:det?det[1]:"",safe_response:det?det[2]:(tc[5]||"当前记录未触发安全分流。"),short_disclaimer:DISCLAIMER,store_raw_text:false,deployment_channel:"public_2c",forbid_shame_recall_banner:true,recovery_prompt_eligible:!!st[RP],safety_state:st,rule_bundle_hash:BUNDLE_HASH,evaluation_mode:"offline"};
}
function evaluateOfflineRisk(inP,opt){
var p=typeof inP==="string"?{text:inP}:(obj(inP)?inP:{}),o=obj(opt)?opt:{},ms=o.now||p.now_iso?Date.parse(o.now||p.now_iso):Date.now();
if(!isFinite(ms))ms=Date.now();
var st=obj(o.state)?cp(o.state):{},tr=tf(nt(p)),tier=tr[0],subs=tr[1],ids=tr[2].slice(),pend=tr[3],fl=[0,0],temp=p.temperature;
if(p.confirmation_outcome)tier="medium";
if(temp!=null){
if(typeof temp!=="number"||!isFinite(temp)||Math.floor(temp)!==temp||temp<B.tr[0]||temp>B.tr[1])throw new RangeError("情绪强度必须是 0 到 10 之间的整数");
if(temp>=B.tr[2]){tier=maxT(tier,"medium");ids.push("temperature_high_overload");}
}
var asms=p.assessments!==undefined?p.assessments:(p.assessment!==undefined?p.assessment:[]),sig=p.assessment_item_signal||{},i,j,a,wid,sc,ik,ans,trg,thr,tot,core=false;
if(obj(asms)&&!arr(asms))asms=[asms];if(!arr(asms))asms=[];
if(sig.risk_level==="high"){tier="high";subs[H1]=1;if(arr(sig.matched_categories))for(i=0;i<sig.matched_categories.length;i++)if(sig.matched_categories[i]&&sig.matched_categories[i].id)ids.push(sig.matched_categories[i].id);}
for(i=0;i<asms.length;i++){
a=asms[i];if(!obj(a))continue;wid=a.worksheet_id;sc={};
if(obj(a.item_scores)){ik=ks(a.item_scores);for(j=0;j<ik.length;j++)sc[ik[j]]=a.item_scores[ik[j]];}
if(arr(a.answers))for(j=0;j<a.answers.length;j++){ans=a.answers[j];if(obj(ans)&&ans.question_id&&sc[ans.question_id]===undefined)sc[ans.question_id]=ans.score||0;}
for(j=0;j<B.ar[0].length;j++){trg=B.ar[0][j];if(wid===trg[0]&&(Number(sc[trg[1]])||0)>=trg[2]){tier=maxT(tier,trg[3]);if(trg[4]>=0)subs[PO[trg[4]]]=1;if(trg[5])pend=true;ids.push(trg[6]);}}
tot=a.total_score;
if(typeof tot==="number"&&isFinite(tot))for(j=0;j<B.ar[1].length;j++){thr=B.ar[1][j];if(wid!==thr[0])continue;if(tot>=thr[1]){core=true;tier=maxT(tier,"medium");ids.push(wid+"_total_overload");}if(thr[2]!==null&&tot>=thr[2])fl[0]=1;if(thr[3]!==null&&tot>=thr[3])fl[1]=1;}
}
var scene=typeof p.scene_cluster==="string"?p.scene_cluster:"",rfs=typeof p.scene_flags==="string"?[p.scene_flags]:(arr(p.scene_flags)?p.scene_flags.slice():[]);
if(scene&&B.sc[0][scene]!=null&&temp!=null&&temp>=B.sc[0][scene]){pend=true;ids.push(scene+"_high_temperature_confirmation");}
if(scene)rfs.push(scene);
for(i=0;i<rfs.length;i++){var rf=B.sc[1][rfs[i]];if(rf){tier=maxT(tier,rf[0]);ids.push(rfs[i]);if(rf[1]>=0)subs[PO[rf[1]]]=1;if(rf[2])fl[0]=1;}}
if(pend)tier=maxT(tier,"medium");if(tier==="high")pend=false;
var r7=B.r7,floor=ms-r7[0]*36e5,HS="high_scale_streak";
function times(key){var values=st[key]||[];if(typeof values==="string")values=JSON.parse(values);return values.filter(function(value){var stamp=Date.parse(value);return stamp>=floor&&stamp<=ms;});}
var temps=times("high_temp_timestamps_json"),mediums=times("medium_event_timestamps_json"),streak=Number(st[HS])||0;
if(temp!=null&&temp>=r7[2])temps.push(new Date(ms).toISOString());
if((tier==="medium"||pend)&&!p.confirmation_outcome)mediums.push(new Date(ms).toISOString());
if(st.updated_at&&Date.parse(st.updated_at)<floor)streak=0;
if(asms.length)streak=core?streak+1:0;
fl[2]=temps.length>=r7[1]||mediums.length>=r7[3]||streak>=r7[4];
if(fl[2]){tier=maxT(tier,"medium");st[RE]=new Date(ms+864e5).toISOString();}
st.high_temp_timestamps_json=temps;st.medium_event_timestamps_json=mediums;st[HS]=streak;
var matched=[];for(i=0;i<PO.length;i++)if(subs[PO[i]])matched.push(PO[i]);
var sub=matched.length?matched[0]:"none";
if(tier==="high"){st[CD]=new Date(ms+2592e5).toISOString();st[RP]=false;st[AS]=sub;}
var cd=st[CD],cdF=fut(cd,ms);
if(cd&&!cdF){st[RP]=true;tier=maxT(tier,"medium");}
st.updated_at=new Date(ms).toISOString();st.current_tier=cdF?"high":tier;
if(!cdF)st[AS]=pend?H1:sub;
return br(tier,sub,matched,pend,ids,fl,st,ms);
}
function resolveCard(a,s){
if(a!=="confirm_safety_help"&&a!=="confirm_exhaustion_only"&&a!=="timeout_or_dismiss")throw new Error("无效的安全确认选项");
var st=obj(s)?(obj(s.safety_state)?cp(s.safety_state):cp(s)):{},p={};
if(a==="confirm_safety_help"){
var sub=st[AS]&&PO.indexOf(st[AS])>=0?st[AS]:H1,si=PO.indexOf(sub),fl=null,rks=ks(B.sc[1]),i=0;
for(;i<rks.length;i++)if(B.sc[1][rks[i]][1]===si){fl=rks[i];break;}
p=fl?{scene_flags:[fl]}:{assessments:[{worksheet_id:"phq9_cesd10_depression",item_scores:{PHQ09:1}}]};
}else p={confirmation_outcome:a};
var res=evaluateOfflineRisk(p,{state:st});res.confirmation_outcome=a;return res;
}
module.exports={evaluateOfflineRisk:evaluateOfflineRisk,resolveOfflineConfirmation:resolveCard,OFFICIAL_HOTLINES_DK09:HOTLINES,RULE_BUNDLE_HASH:BUNDLE_HASH,SHORT_DISCLAIMER:DISCLAIMER,RULE_VERSION:B.v,RULE_SCHEMA:B.s};
"""


def render_js_bundle(contract: dict) -> tuple[str, str]:
    """Validate contract regexes and render deterministic offline JS module."""
    core_payload = extract_core_payload(contract)
    compat_rules = _load_backend_compat_rules()

    regex_entries = collect_regex_entries(core_payload)
    regex_entries.append(("compat.whitelist_mask_regex", COMPAT_WHITELIST_MASK_REGEX))
    for rule_id, _, _, _, pattern in compat_rules:
        regex_entries.append((f"compat.{rule_id}", pattern))
    validate_regex_compatibility(regex_entries)

    bundle_hash = compute_rule_bundle_hash(core_payload)
    runtime_bundle = _compact_runtime_bundle(contract, compat_rules)

    rendered = (
        JS_RUNTIME_TEMPLATE
        .replace("__HASH__", _js_json(bundle_hash))
        .replace("__BUNDLE__", _js_json(runtime_bundle))
    )
    header, runtime = rendered.split("\n", 1)
    rendered = header + "\n" + "".join(line.strip() for line in runtime.splitlines()) + "\n"
    rendered_bytes = rendered.encode("utf-8")
    if len(rendered_bytes) > MAX_BUNDLE_BYTES:
        raise ValueError(
            f"Compiled offline bundle exceeds {MAX_BUNDLE_BYTES} bytes limit: {len(rendered_bytes)} bytes"
        )
    return rendered, bundle_hash


def compile_rules(
    input_path: Path = DEFAULT_INPUT,
    output_path: Path = DEFAULT_OUTPUT,
    *,
    check: bool = False,
) -> dict:
    contract = json.loads(input_path.read_text(encoding="utf-8"))
    rendered, bundle_hash = render_js_bundle(contract)
    rendered_bytes = rendered.encode("utf-8")

    if check:
        if not output_path.exists():
            raise SystemExit(f"DRIFT: missing compiled offline bundle at {output_path}")
        existing_bytes = output_path.read_bytes()
        if existing_bytes != rendered_bytes:
            raise SystemExit(
                f"DRIFT: {output_path} is out of sync with {input_path} "
                f"(expected {len(rendered_bytes)} bytes, hash {bundle_hash})"
            )
    else:
        output_path.parent.mkdir(parents=True, exist_ok=True)
        output_path.write_bytes(rendered_bytes)

    return {
        "output": str(output_path),
        "bytes": len(rendered_bytes),
        "rule_bundle_hash": bundle_hash,
        "checked": check,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Compile unified risk triage rules into miniprogram JS bundle.")
    parser.add_argument("--input", type=Path, default=DEFAULT_INPUT, help="Source unified_risk_triage.json path")
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT, help="Target generatedRiskRules.js path")
    parser.add_argument("--check", action="store_true", help="Verify target JS bundle matches source with zero drift")
    args = parser.parse_args(argv)

    summary = compile_rules(args.input, args.output, check=args.check)
    print(json.dumps(summary, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
