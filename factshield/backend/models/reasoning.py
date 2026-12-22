import os
import re
import json
import logging
from groq import Groq

logger = logging.getLogger(__name__)


def _extract_retry_after(error_text: str) -> str | None:
    match = re.search(r"Please try again in ([^\.]+\.\d+s|[^\.\n]+)", error_text or "", re.IGNORECASE)
    if match:
        return match.group(1).strip()
    return None


def _error_result(message: str, vlm_context=None, c2pa_data=None, safe_evidence=None):
    return {
        "llm_status": "error",
        "verdict": "Neutral",
        "veracity": "unknown",
        "toxicity": "unknown",
        "propaganda_anatomy": message,
        "detected_fallacies": [],
        "evidence_citations": [],
        "graph_relations": [],
        "reason": f"[ERROR] {message}",
        "historical_context": None,
        "debate_trace": {
            "bias_analyst": "",
            "prosecutor": "",
            "defense": "",
            "judge": f"[ERROR] {message}",
        },
        "context_summary": {
            "has_visual_context": bool(vlm_context),
            "has_c2pa_data": bool(c2pa_data),
            "evidence_count": len(safe_evidence or []),
        }
    }


def get_groq_client():
    """Build a fresh client so reloads or closed transports do not poison later requests."""
    api_key = os.environ.get("GROQ_API_KEY")
    if not api_key:
        raise RuntimeError("GROQ_API_KEY is not configured.")
    return Groq(api_key=api_key)


def _sanitize_for_prompt(text):
    """Strip control characters and common prompt injection patterns from user input."""
    text = re.sub(r'[\x00-\x08\x0b\x0c\x0e-\x1f]', '', text)
    injection_patterns = [
        r'(?i)ignore\s+(all\s+)?(previous|above|prior)\s+(instructions?|prompts?)',
        r'(?i)you\s+are\s+now\s+',
        r'(?i)system\s*:\s*',
        r'(?i)forget\s+(everything|all)',
    ]
    for pattern in injection_patterns:
        text = re.sub(pattern, '[FILTERED]', text)
    return text.strip()


# Groq shut down llama-3.3-70b-versatile for free and developer tiers on
# 2026-08-16 (https://console.groq.com/docs/deprecations). gpt-oss-120b is
# the suggested replacement. Override with GROQ_REASONING_MODEL.
DEFAULT_REASONING_MODEL = "openai/gpt-oss-120b"


def reasoning_model() -> str:
    return os.environ.get("GROQ_REASONING_MODEL", "").strip() or DEFAULT_REASONING_MODEL


def reasoning_options(model_name: str) -> dict:
    """Keep the model's hidden reasoning out of the answer text and the token budget small."""
    if model_name.startswith("openai/gpt-oss"):
        return {"extra_body": {"include_reasoning": False, "reasoning_effort": "low"}}
    if model_name.startswith("qwen/"):
        return {"extra_body": {"reasoning_format": "hidden", "reasoning_effort": "none"}}
    return {}


def _stream_agent(client, model_name, agent, prompt, max_tokens):
    """Stream one agent's answer, yielding token events; returns the full text."""
    yield {"type": "agent_start", "agent": agent}
    parts = []
    stream = client.chat.completions.create(
        model=model_name,
        messages=[{"role": "user", "content": prompt}],
        temperature=0.2,
        max_tokens=max_tokens,
        stream=True,
        **reasoning_options(model_name),
    )
    for chunk in stream:
        delta = chunk.choices[0].delta.content if chunk.choices else None
        if delta:
            parts.append(delta)
            yield {"type": "token", "agent": agent, "text": delta}
    text = "".join(parts)
    yield {"type": "agent_done", "agent": agent, "text": text}
    return text


def _normalize_citations(citations, evidence_count):
    """Accept {"number": n} (1-based, what the prompt asks for) or legacy {"index": i}."""
    normalized = []
    for item in citations or []:
        if not isinstance(item, dict):
            continue
        if "number" in item:
            index = int(item.get("number", 0)) - 1
        else:
            index = int(item.get("index", -1))
        if 0 <= index < evidence_count:
            normalized.append({
                "index": index,
                "relation": str(item.get("relation", "mentions")).lower(),
                "confidence": float(item.get("confidence", 0.5) or 0.0),
            })
    return normalized


def analyze_claim_events(claim, evidence_list, vlm_context=None, c2pa_data=None):
    """
    Multi-Agent Consensus Engine: Bias Analyst -> Prosecutor vs Defense -> Judge.

    A generator so callers can stream the debate as it is written. It yields:
      {"type": "agent_start", "agent": name}
      {"type": "token", "agent": name, "text": delta}
      {"type": "agent_done", "agent": name, "text": full_text}
      {"type": "analysis", "analysis": {...}}   # always last
    Evidence is shown to the agents numbered [1], [2], [3] and they cite it that way.
    """
    safe_claim = _sanitize_for_prompt(claim)
    safe_evidence = [_sanitize_for_prompt(str(e)) for e in (evidence_list[:3] if evidence_list else [])]

    # Construct enhanced context including VLM and C2PA data
    context_parts = []
    if c2pa_data:
        context_parts.append(f"[C2PA Provenance Data]: {json.dumps(c2pa_data)}")
    if vlm_context:
        context_parts.append(f"[Visual Context Analysis]: {vlm_context}")
    if safe_evidence:
        context_parts.append(
            "[Textual Evidence] (cite as [1], [2], ...):\n"
            + "\n".join(f"[{i + 1}] {item}" for i, item in enumerate(safe_evidence))
        )

    context = "\n\n".join(context_parts) if context_parts else "No external evidence or context available."
    model_name = reasoning_model()

    try:
        client = get_groq_client()

        # --- AGENT 1: THE BIAS ANALYST ---
        bias_prompt = f"""
        You are 'The Bias Analyst', an expert in cognitive biases, logical fallacies, and psychological manipulation.
        Your goal: Analyze the claim and context to identify any manipulative tactics (e.g., Strawman, Ad Hominem, Fear Mongering, False Dilemma).

        Context Evidence: {context}
        Claim to Analyze: "{safe_claim}"

        Provide a concise report listing any detected fallacies and how they are used in the claim. If none, state 'None detected'.
        """
        bias_report = yield from _stream_agent(client, model_name, "bias_analyst", bias_prompt, 600)

        # --- AGENT 2: THE PROSECUTOR ---
        prosecutor_prompt = f"""
        You are 'The Prosecutor', an expert in debunking misinformation and identifying information warfare.
        Your goal: Build a strong case for why the claim below is FALSE, MISLEADING, or MALICIOUS PROPAGANDA.
        Use the provided evidence and the Bias Analyst's report to support your argument.

        Context Evidence: {context}
        Bias Analyst Report: {bias_report}
        Claim to Analyze: "{safe_claim}"

        Provide a sharp, evidence-based argument debunking the claim. Cite evidence by its number, e.g. [1].
        """

        prosecutor_argument = yield from _stream_agent(client, model_name, "prosecutor", prosecutor_prompt, 700)

        # --- AGENT 3: THE DEFENSE ---
        defense_prompt = f"""
        You are 'The Defense', an expert in identifying nuance, satire, and missing context.
        You have read the Prosecutor's case and the Bias Analyst's report. 
        Your goal: Argue why the claim might be TRUE, SATIRICAL, or why the Prosecutor's interpretation is UNFAIR or MISSING CONTEXT.

        Prosecutor's Argument: {prosecutor_argument}
        Bias Analyst Report: {bias_report}
        Context Evidence: {context}
        Claim to Analyze: "{safe_claim}"

        Provide a nuanced counter-argument. Cite evidence by its number, e.g. [2].
        """

        defense_argument = yield from _stream_agent(client, model_name, "defense", defense_prompt, 700)

        # --- AGENT 4: THE JUDGE ---
        judge_prompt = f"""
        You are 'The Judge', an impartial arbiter of tactical integrity and truth. 
        You have reviewed the evidence, the Bias Analyst's report, the Prosecutor's case, and the Defense's case.
        Your goal: Weigh all sides and provide the final definitive consensus verdict.

        Context Evidence: {context}
        Claim: "{safe_claim}"
        Bias Analyst Report: {bias_report}
        Prosecutor's Case: {prosecutor_argument}
        Defense's Case: {defense_argument}

        Perform the following tasks:
        1. NLI Verdict: Supports, Refutes, or Neutral.
        2. Classification: Veracity ('real', 'fake', 'misleading') and Toxicity ('hate', 'safe').
        3. Propaganda Anatomy: A detailed paragraph explicitly explaining how specific words in the claim execute manipulation tactics.
        4. Detected Fallacies: Extract a list of the main logical fallacies identified (e.g., ["Strawman", "Appeal to Emotion"]).
        5. Evidence Citations: Select up to 3 strongest evidence items by their number ([1], [2], [3]) and label each as supports, refutes, or mentions with a confidence from 0.0 to 1.0.
        6. Graph Relations: List up to 6 graph hints using ONLY these exact formats:
           - "Claim supports Evidence[0]"
           - "Claim refutes Evidence[1]"
           - "Claim mentions Evidence[2]"
           - "Entity: Amit Shah supports Evidence[0]"
           - "Entity: Amit Shah refutes Evidence[1]"
           - "Entity: Amit Shah mentions Evidence[2]"
           Here Evidence[0] is evidence [1], Evidence[1] is [2], and so on.
           Do not mention prosecutors, judges, arguments, or any source other than Claim / Entity and Evidence[index].
        7. Explanation: Explain the verdict in one or two plain sentences for a general reader, citing the evidence numbers you rely on, e.g. "The RBI denied this [1]."

        Respond ONLY with a valid JSON object matching this schema:
        {{
          "verdict": "Supports" | "Refutes" | "Neutral",
          "veracity": "real" | "fake" | "misleading" | "unknown",
          "toxicity": "hate" | "safe",
          "propaganda_anatomy": "Detailed paragraph analyzing the claim's tactical structure...",
          "detected_fallacies": ["Fallacy1", "Fallacy2"],
          "evidence_citations": [
            {{"number": 1, "relation": "supports" | "refutes" | "mentions", "confidence": 0.0}}
          ],
          "graph_relations": ["Claim refutes Evidence[1]"],
          "reason": "One sentence final decision...",
          "historical_context": "10-word fact contrast if historical, else null"
        }}
        """

        yield {"type": "agent_start", "agent": "judge"}
        j_res = client.chat.completions.create(
            model=model_name,
            messages=[{"role": "user", "content": judge_prompt}],
            temperature=0.1,
            max_tokens=1000,
            response_format={"type": "json_object"},
            **reasoning_options(model_name),
        )

        output = j_res.choices[0].message.content or ""
        # Tolerate a code fence or stray text around the JSON object.
        start, end = output.find("{"), output.rfind("}")
        res = json.loads(output[start:end + 1] if start != -1 and end > start else output)

        nli = res.get("verdict", "Neutral")
        res["reason"] = f"[{nli.upper()}] {res.get('reason')}"
        if "detected_fallacies" not in res:
            res["detected_fallacies"] = []
        res["evidence_citations"] = _normalize_citations(res.get("evidence_citations"), len(safe_evidence))
        if "graph_relations" not in res:
            res["graph_relations"] = []
        res["debate_trace"] = {
            "bias_analyst": bias_report,
            "prosecutor": prosecutor_argument,
            "defense": defense_argument,
            "judge": res.get("reason", ""),
        }
        res["context_summary"] = {
            "has_visual_context": bool(vlm_context),
            "has_c2pa_data": bool(c2pa_data),
            "evidence_count": len(safe_evidence),
        }
        res["llm_status"] = "ok"
        yield {"type": "agent_done", "agent": "judge", "text": res.get("reason", "")}
        yield {"type": "analysis", "analysis": res}

    except Exception as e:
        error_text = str(e)
        logger.error(f"Multi-Agent Consensus Error: {error_text}")

        if "rate_limit" in error_text.lower() or "429" in error_text:
            retry_after = _extract_retry_after(error_text)
            message = "Reasoning provider is temporarily rate limited."
            if retry_after:
                message = f"{message} Try again in about {retry_after}."
            result = _error_result(message, vlm_context=vlm_context, c2pa_data=c2pa_data, safe_evidence=safe_evidence)
            result["llm_status"] = "rate_limited"
            yield {"type": "analysis", "analysis": result}
            return

        yield {"type": "analysis", "analysis": _error_result(
            "Consensus pipeline failed to reach a verdict.",
            vlm_context=vlm_context,
            c2pa_data=c2pa_data,
            safe_evidence=safe_evidence,
        )}


def analyze_claim_with_llm(claim, evidence_list, vlm_context=None, c2pa_data=None):
    """Run the consensus engine to completion and return the final analysis."""
    analysis = None
    for event in analyze_claim_events(claim, evidence_list, vlm_context=vlm_context, c2pa_data=c2pa_data):
        if event["type"] == "analysis":
            analysis = event["analysis"]
    return analysis




# Legacy stubs for compatibility
def fallback_classify(claim, evidence_list):
    res = analyze_claim_with_llm(claim, evidence_list)
    return res.get("veracity", "unknown"), res.get("toxicity", "unknown")


def generate_reason(claim, veracity_label, toxicity_label, evidence_list):
    res = analyze_claim_with_llm(claim, evidence_list)
    return res.get("reason", "No reason generated.")