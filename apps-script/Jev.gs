/**
 * Jev(TypeSafe AI) 항목 분류.
 *
 * Claude Vision 은 영수증 글자(날짜·금액·상호·상품)를 읽고, 항목·세부항목은 Jev 가 정합니다.
 * Jev 는 보기마다 확률을 돌려주므로 "애매한 분류"를 골라 확인을 부탁할 수 있습니다.
 *
 * · 스크립트 속성 TYPESAFE_API_KEY 가 없거나 Jev 호출이 실패하면 Claude 의 제안을 그대로 씁니다.
 * · 사용자가 저장할 때 제안과 다르게 고친 분류는 JEV_EXAMPLES 에 쌓여(최근 40건)
 *   다음 판정 때 "이 사용자의 지난 분류"로 함께 보내집니다.
 * · Jev 에는 상호·상품명·금액만 보냅니다. 영수증 사진은 보내지 않습니다.
 */

var JEV_URL_ = 'https://api.typesafe.ai/v1/systemone';
var JEV_MODEL_ = 'jev-latest';
var JEV_CHECK_BELOW_ = 0.7;      // 항목 확신도가 이보다 낮으면 '확인 필요'
var JEV_SUB_CHECK_BELOW_ = 0.6;  // 목회비 세부항목 확신도가 이보다 낮으면 '확인 필요'
var JEV_EXAMPLES_KEY_ = 'JEV_EXAMPLES';
var JEV_EXAMPLES_MAX_ = 40;

var JEV_CATEGORY_CRITERIA_ = {
  '목회비': '목회 활동에 쓴 개인 목회비. 식당·카페·배달 음식 등 성도와 함께한 식사, 심방 선물·주차비, '
    + '헬스장·요가 등 건강관리, 서점·도서, 세미나·강의 수강료, 경조사비, 사역용 소프트웨어 구독, 차량 정비',
  '주유비': '주유소에서 넣은 기름값. 주유소 상호(S-OIL, GS칼텍스, SK에너지, OO에너지 등)나 휘발유·경유 같은 유종 표기',
  '경비': '교회 사역에 쓰는 물품·소모품 구입 등 목회비·주유비가 아닌 일반 경비'
};

var JEV_SUB_CRITERIA_ = {
  '건강관리': '헬스장·수영장·요가원·필라테스 등 운동 이용료',
  '도서구입': '서점·온라인 도서 구입',
  '심방': '성도와의 식사·카페, 심방 선물, 심방 때의 주차비',
  '경조사비': '조의금·축의금·화환 등 경조사',
  '세미나·강의수강': '세미나·강의·교육 수강료',
  '자동차관리': '타이어·정비·오일 교환·세차 등 차량 관리 (기름값 제외)',
  '사역도구': 'Claude·ChatGPT·Obsidian·1Password 등 사역용 소프트웨어·구독',
  '기타': '위 어디에도 맞지 않는 목회비'
};

/**
 * @param {Object} parsed Claude 가 읽은 값 (vendor, product, amount, suggested_category, suggested_subcategory)
 * @return {Object|null} { category, subcategory, confidence, subConfidence, top, check, by } — 못 하면 null
 */
function jevClassify_(parsed) {
  var key = prop_('TYPESAFE_API_KEY');
  if (!key) return null;
  var vendor = String(parsed.vendor || '').trim();
  var product = String(parsed.product || '').trim();
  if (!vendor && !product) return null;

  // 상호·상품이 똑같은 영수증을 예전에 직접 고쳤으면 Jev 에 묻지 않고 그 분류를 그대로 씁니다.
  // (힌트로만 주면 Jev 가 따르지 않을 때가 있어서입니다.)
  var key0 = exampleKey_(vendor, product);
  var known = jevExamples_().filter(function (e) { return e.키 === key0; })[0];
  if (known) {
    return {
      by: 'memory', category: known.항목, subcategory: known.세부 || '',
      confidence: 1, subConfidence: known.항목 === '목회비' ? 1 : null,
      top: [], claudeCategory: parsed.suggested_category || '', check: false
    };
  }

  var state = {
    vendor: vendor || '(읽지 못함)',
    product: product || '(없음)',
    amount_won: num_(parsed.amount) || null,
    past_corrections: jevExamples_().slice(0, 20).map(function (e) {
      return e.이름 + ' → ' + e.항목 + (e.세부 ? ' / ' + e.세부 : '');
    })
  };
  var body = {
    state: state,
    model: JEV_MODEL_,
    questions: {
      category: {
        type: 'choice',
        instructions: '한국 교회 목회자의 영수증 한 장입니다. 이 지출은 어느 항목입니까? '
          + '상호만 보지 말고 상품명도 함께 보세요. past_corrections 는 이 목회자가 예전에 직접 고친 분류이니 같은 곳이면 그대로 따르세요.',
        criteria: JEV_CATEGORY_CRITERIA_
      },
      subcategory: {
        type: 'choice',
        instructions: '이 지출이 목회비라면 세부항목은 무엇입니까? past_corrections 에 같은 곳이 있으면 그대로 따르세요.',
        criteria: JEV_SUB_CRITERIA_
      }
    }
  };

  var res;
  try {
    res = UrlFetchApp.fetch(JEV_URL_, {
      method: 'post',
      contentType: 'application/json',
      headers: { Authorization: 'Bearer ' + key, Accept: 'application/json' },
      payload: JSON.stringify(body),
      muteHttpExceptions: true
    });
  } catch (e) {
    console.warn('Jev 연결 실패: ' + (e && e.message ? e.message : e));
    return null;
  }
  if (res.getResponseCode() !== 200) {
    console.warn('Jev 오류 (' + res.getResponseCode() + '): ' + res.getContentText().slice(0, 200));
    return null;
  }

  var a;
  try { a = JSON.parse(res.getContentText()).answers; } catch (e) { return null; }
  var cat = a && a.category, sub = a && a.subcategory;
  if (!cat || CATEGORIES.indexOf(cat.choice) < 0) return null;

  var out = {
    by: 'jev',
    category: cat.choice,
    confidence: round2_(cat.confidence),
    top: topTwo_(cat.probabilities),
    subcategory: '',
    subConfidence: null
  };
  if (out.category === '목회비' && sub && SUBCATEGORIES.indexOf(sub.choice) >= 0) {
    out.subcategory = sub.choice;
    out.subConfidence = round2_(sub.confidence);
    out.subTop = topTwo_(sub.probabilities);
  }
  // Claude 와 Jev 가 항목을 다르게 봤거나, Jev 확신이 낮으면 확인을 부탁합니다.
  out.claudeCategory = parsed.suggested_category || '';
  out.check = out.confidence < JEV_CHECK_BELOW_
    || (out.category === '목회비' && out.subConfidence !== null && out.subConfidence < JEV_SUB_CHECK_BELOW_)
    || (!!out.claudeCategory && out.claudeCategory !== out.category);
  return out;
}

/** 같은 영수증인지 비교하는 키: 상호와 상품명을 정리해 붙인 것 */
function exampleKey_(vendor, product) {
  return normalizeName_(vendor) + '|' + normalizeName_(product);
}

function round2_(x) { return Math.round(Number(x || 0) * 100) / 100; }

/** 확률이 높은 두 보기: [{이름, 확률}] */
function topTwo_(probs) {
  return Object.keys(probs || {})
    .map(function (k) { return { 이름: k, 확률: round2_(probs[k]) }; })
    .sort(function (x, y) { return y.확률 - x.확률; })
    .slice(0, 2);
}

/** 사용자가 고친 분류 예시 (최근 것이 앞) */
function jevExamples_() {
  try { return JSON.parse(prop_(JEV_EXAMPLES_KEY_, '[]')) || []; } catch (e) { return []; }
}

/**
 * 저장할 때 호출. 제안(분류제안)과 사용자가 고른 분류가 다르거나, 확인 필요였던 것을 확정했으면
 * 그 상호를 예시로 남깁니다. 같은 상호는 최신 것 하나만 둡니다.
 * @param {Object} suggestion { 상호, 상품, 항목, 세부, 확인필요 }
 */
function rememberCorrection_(suggestion, 항목, 세부) {
  if (!suggestion || typeof suggestion !== 'object') return;
  var vendor = String(suggestion.상호 || '').trim(), product = String(suggestion.상품 || '').trim();
  var name = (vendor + (product && product !== vendor ? ' · ' + product : '')).slice(0, 60);
  if (!name || CATEGORIES.indexOf(항목) < 0) return;
  var changed = suggestion.항목 !== 항목 || (항목 === '목회비' && String(suggestion.세부 || '') !== String(세부 || ''));
  if (!changed && !suggestion.확인필요) return;

  var key = exampleKey_(vendor, product);
  var list = jevExamples_().filter(function (e) { return e.키 !== key; });
  list.unshift({ 키: key, 이름: name, 항목: 항목, 세부: 항목 === '목회비' ? String(세부 || '') : '' });
  try {
    props_().setProperty(JEV_EXAMPLES_KEY_, JSON.stringify(list.slice(0, JEV_EXAMPLES_MAX_)));
  } catch (e) {
    console.warn('분류 예시 저장 실패: ' + (e && e.message ? e.message : e));
  }
}
