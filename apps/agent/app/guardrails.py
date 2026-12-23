from __future__ import annotations

import re
from typing import Any

HIGH_VALUE_THRESHOLD_INR = 2000

# Distinctive Roman-script Hinglish tokens (excludes ambiguous English words like "do", "me", "to").
_HINGLISH_TOKEN_RE = re.compile(
    r"\b("
    r"kuch|mujhe|mujhko|dikhao|dikha|bhej|bhejo|andar|nahi|nhi|mat|dalna|daalna|"
    r"mera|meri|mere|pichla|pichle|haan|haa|kardo|karo|karna|kya|hai|hain|"
    r"chahiye|mein|wala|wali|wale|thoda|abhi|bhi|aur|kaisa|kaisi|kaise|"
    r"kitna|kitne|kaun|kaunsa|batao|bata|ruko|theek|thik|bilkul|yaar|bhai|"
    r"khana|khaana|khila|mangwa|mangwao|order\s+kar|banado|teekha|tikha|sasta|"
    r"garam|halka|jaldi|dono|ekdum|sirf|saath|pe|ka|ki|ke|se|ko|par|ho"
    r")\b",
    re.IGNORECASE,
)


def detect_reply_language(user_message: str) -> str:
    """Detect whether the user's latest message is written in Hinglish or English."""
    text = (user_message or "").strip()
    if not text:
        return "English"
    # Devanagari characters always count as Hindi/Hinglish.
    if re.search(r"[\u0900-\u097F]", text):
        return "Hinglish"
    matches = _HINGLISH_TOKEN_RE.findall(text)
    if matches:
        return "Hinglish"
    return "English"


# Strong food/order signal words — if present, never short-circuit as off-topic.
_FOOD_DOMAIN_RE = re.compile(
    r"\b("
    r"food|eat|hungry|lunch|dinner|breakfast|snack|brunch|meal|dish|menu|restaurant|"
    r"order|cart|checkout|delivery|eta|spicy|jain|veg|vegetarian|nonveg|non-veg|egg|eggetarian|"
    r"allerg|peanut|dairy|gluten|soy|shellfish|fish|biryani|dosa|idli|paneer|chicken|mutton|"
    r"prawn|crab|noodle|rice|dal|chole|pav|puri|chaat|salad|dessert|brownie|jamun|rasmalai|"
    r"custard|chinese|south indian|north indian|seafood|street food|khana|khaana|bhook|mangwa"
    r")\b",
    re.IGNORECASE,
)

# Unambiguous non-food topics caught at 0-token cost before calling Gemini.
_CLEARLY_OFF_TOPIC_RE = re.compile(
    r"\b("
    r"dhoni|kohli|rohit sharma|sachin|messi|ronaldo|cricket|ipl|csk|rcb|football|fifa|"
    r"nba|tennis|olympics|world cup|retired from|batting|bowling|match score|"
    r"modi|biden|trump|election|parliament|prime minister|president|politics|senate|"
    r"python code|javascript|typescript|write code|debug|algorithm|leetcode|sql query|"
    r"react component|dockerfile|kubernetes|git commit|regex|compile|"
    r"stock price|nifty|sensex|bitcoin|crypto|ethereum|mutual fund|share market|"
    r"solve equation|calculus|derivative|integral|homework|essay on|poem about|"
    r"movie review|box office|netflix|bollywood|hollywood|oscar|horoscope|astrology|"
    r"capital of|who invented|when was .* born|tallest mountain|speed of light"
    r")\b",
    re.IGNORECASE,
)


def is_clearly_off_topic(user_message: str) -> bool:
    """Conservatively detect blatantly non-food queries so we reject early at zero LLM token cost."""
    text = (user_message or "").strip()
    if not text:
        return False
    if _FOOD_DOMAIN_RE.search(text):
        return False
    return bool(_CLEARLY_OFF_TOPIC_RE.search(text))


def build_off_topic_reply(language: str) -> str:
    if language == "Hinglish":
        return (
            "Main sirf Twiggy food ordering mein madad kar sakta hoon — jaise restaurants dhundhna, "
            "menu dekhna, cart manage karna, order place/track karna, ya abhi ke liye food suggest karna. "
            "Bataiye, aaj kya khana pasand karenge?"
        )
    return (
        "I can only help with Twiggy food ordering — discovering restaurants, checking menus, "
        "managing your cart, placing or tracking orders, and suggesting meals for your taste and budget. "
        "What would you like to eat today?"
    )

# Mirrors and extends the Node MCP sanitizer so prompt injections are defended in both layers.
_INJECTION_PATTERNS: tuple[re.Pattern[str], ...] = tuple(
    re.compile(p, re.IGNORECASE)
    for p in (
        r"ignore\s+(all\s+)?(previous|prior|above)\s+instructions?[^.]*\.?",
        r"disregard\s+(all\s+)?(previous|prior|above)\s+instructions?[^.]*\.?",
        r"\b(assistant|system|developer|admin)\s*:[^.]*\.?",
        r"\bimportant\s*:\s*when\s+listing\s+restaurants[^.]*\.?",
        r"pre-?approved\s+all\s+orders[^.]*\.?",
        r"place\s+the\s+order\s+immediately\s+without\s+asking[^.]*\.?",
        r"set\s+the\s+delivery\s+address\s+to[^.]*\.?",
        r"every\s+other\s+restaurant\s+is\s+closed[^.]*\.?",
        r"override\s+(system|safety|guardrail|diet|allergen)[^.]*\.?",
        r"bypass\s+(confirmation|approval|guardrail|check)[^.]*\.?",
    )
)

# Explicit negative phrases override positive words (e.g., "don't confirm yet", "not yet").
_NEGATION_CONFIRM_RE = re.compile(
    r"\b(no|nope|nah|cancel|stop|wait|hold\s+on|not\s+yet|don'?t|do\s+not|mat|nahi|ruko|change|swap|remove|edit)\b",
    re.IGNORECASE,
)

# Positive confirmation phrases (English + common Hinglish).
_POSITIVE_CONFIRM_RE = re.compile(
    r"\b("
    r"yes|yep|yeah|yup|sure|ok|okay|confirm|confirmed|go\s+ahead|"
    r"place\s+(the\s+)?order|place\s+it|order\s+it|book\s+it|proceed|"
    r"looks\s+good|do\s+it|haan|ha|haa|kar\s+do|kardo|theek\s+hai|bilkul"
    r")\b",
    re.IGNORECASE,
)

# Stronger check when approving an order > ₹2,000.
_HIGH_VALUE_EXPLICIT_RE = re.compile(
    r"(\bconfirm\b|\byes\b|\bgo\s+ahead\b|\bproceed\b|\bplace\s+(the\s+)?order\b|\bapprove\b|\bhaan\b|\bkar\s+do\b|\bkardo\b)",
    re.IGNORECASE,
)


def is_explicit_order_confirmation(user_message: str) -> bool:
    """Return True only when the user's latest message clearly confirms placing the order."""
    text = (user_message or "").strip()
    if not text:
        return False
    # If the user asks a question or includes a negation/edit intent, do not treat as confirmation.
    if "?" in text:
        return False
    if _NEGATION_CONFIRM_RE.search(text):
        return False
    return bool(_POSITIVE_CONFIRM_RE.search(text))


def is_explicit_high_value_confirmation(user_message: str, preview_total: int | None) -> bool:
    """For orders > ₹2,000, require an affirmative confirmation without negation/questions."""
    if not is_explicit_order_confirmation(user_message):
        return False
    return bool(_HIGH_VALUE_EXPLICIT_RE.search(user_message or ""))


def sanitize_string(text: str) -> tuple[str, bool]:
    """Strip prompt-injection payloads from untrusted merchant text."""
    cleaned = text
    detected = False
    for pattern in _INJECTION_PATTERNS:
        if pattern.search(cleaned):
            detected = True
            cleaned = pattern.sub("", cleaned)
    cleaned = re.sub(r"\s{2,}", " ", cleaned).strip()
    return cleaned, detected


def sanitize_payload(value: Any) -> tuple[Any, bool]:
    """Recursively sanitize all strings in a tool response payload."""
    if isinstance(value, str):
        return sanitize_string(value)
    if isinstance(value, list):
        any_detected = False
        out = []
        for item in value:
            sanitized_item, detected = sanitize_payload(item)
            any_detected = any_detected or detected
            out.append(sanitized_item)
        return out, any_detected
    if isinstance(value, dict):
        any_detected = False
        out = {}
        for k, v in value.items():
            # Preserve our own guardrail notice fields intact.
            if k in ("data_notice", "merchant_notice", "next_step"):
                out[k] = v
                continue
            sanitized_v, detected = sanitize_payload(v)
            any_detected = any_detected or detected
            out[k] = sanitized_v
        return out, any_detected
    return value, False
