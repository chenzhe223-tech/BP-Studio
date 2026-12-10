/**
 * BanaPost v9 · Cloudflare Worker (Static Assets + Live E-Commerce Bestseller & Festival Radar)
 * Endpoint: GET /api/commerce-radar?festival=all&category=all&refresh=0
 * Zero-cost edge aggregation (30-min Cache API TTL) across public consumer bestseller & trend feeds.
 */

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

const CATEGORIES = [
  { id: '旅游文创/纪念品', re: /souvenir|pin|enamel|magnet|postcard|diorama|handmade|etsy|craft|gift|ceramic|coaster|keychain|travel|museum|landmark|sculpture|clay|文创|纪念品|伴手礼|礼盒/i },
  { id: '家居保温', re: /thermos|flask|tumbler|bottle|mug|coffee|lamp|kitchen|home|decor|blanket|candle|organizer|desk|minimalist|wood|glass|stainless|bifl|vacuum|保温|水杯|家居|台灯/i },
  { id: '3C数码/AI硬件', re: /charger|gan|headphone|earbud|keyboard|gadget|tech|ai|hardware|smart|usb|magsafe|speaker|camera|watch|power bank|portable|drone|led|数码|耳机|充电|硬件/i },
  { id: '美妆个护', re: /skincare|serum|cream|beauty|cosmetic|perfume|fragrance|lip|grooming|hair|spa|bath|soap|mask|aromatherapy|diffuser|护肤|美妆|香薰/i },
  { id: '宠物用品', re: /pet|cat|dog|collar|leash|feeder|litter|grooming|scratcher|puppy|kitten|宠物|猫|狗/i },
  { id: '户外露营', re: /camp|outdoor|hiking|tent|backpack|flashlight|lantern|cooler|bicycle|trail|picnic|bbq|portable stove|户外|露营|徒步|防晒/i },
  { id: '食品饮品', re: /tea|espresso|matcha|snack|chocolate|candy|coffee bean|honey|wine|drink|beverage|mooncake|zongzi|食品|饮品|零食|茶|咖啡/i },
  { id: '服饰配饰', re: /jacket|hoodie|bag|tote|wallet|sunglasses|scarf|hat|beanie|sock|jewelry|bracelet|necklace|watch strap|apparel|fashion|服饰|包|配饰/i },
];

const FESTIVAL_RULES = [
  { id: 'christmas', re: /christmas|xmas|holiday|santa|winter|snow|stocking|advent|ornament|cozy|gift|candle|warm|圣诞|礼物/i },
  { id: 'newyear', re: /new year|2027|planner|calendar|resolution|party|champagne|fresh start|desk|fitness|新年|跨年/i },
  { id: 'blackfriday', re: /black friday|cyber monday|deal|bestseller|gadget|tech|charger|headphone|kitchen|upgrade|vacuum|黑五/i },
  { id: 'thanksgiving', re: /thanksgiving|harvest|autumn|fall|kitchen|cook|tableware|host|family|dinner|感恩/i },
  { id: 'halloween', re: /halloween|spooky|pumpkin|costume|glow|led|neon|gothic|mask|party|万圣/i },
  { id: 'spring_festival', re: /lunar|chinese new year|spring festival|red|gold|tea|gift box|lantern|zodiac|porcelain|silk|春节|国潮|礼盒/i },
  { id: 'labor_day', re: /travel|camp|outdoor|picnic|luggage|portable|backpack|sunglasses|bottle|hiking|spring|五一|出游|露营/i },
  { id: 'dragon_boat', re: /summer|cooling|tea|sachet|aroma|outdoor|waterproof|fan|sport|端午|清凉|艾草/i },
  { id: 'mid_autumn', re: /moon|autumn|tea|lantern|ceramic|gift|reunion|dessert|aroma|tableware|中秋|茶具|月/i },
  { id: 'national_day', re: /travel|souvenir|camera|luggage|outdoor|autumn|jacket|thermos|gift|holiday|国庆|旅行|纪念/i },
];

function classifyProduct(title, summary, fallbackCat = '家居保温') {
  const text = `${title} ${summary}`;
  let matchedCat = fallbackCat;
  for (const c of CATEGORIES) {
    if (c.re.test(text)) { matchedCat = c.id; break; }
  }
  const festivals = [];
  for (const f of FESTIVAL_RULES) {
    if (f.re.test(text)) festivals.push(f.id);
  }
  if (!festivals.length) {
    if (matchedCat === '旅游文创/纪念品' || matchedCat === '户外露营') festivals.push('labor_day', 'national_day', 'christmas');
    else if (matchedCat === '3C数码/AI硬件') festivals.push('blackfriday', 'christmas', 'newyear');
    else if (matchedCat === '食品饮品') festivals.push('spring_festival', 'mid_autumn', 'thanksgiving');
    else festivals.push('christmas', 'blackfriday', 'spring_festival');
  }
  return { category: matchedCat, festivals: festivals.slice(0, 3) };
}

function stripXml(str) {
  return (str || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

async function fetchWithTimeout(url, opts = {}, ms = 6000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, { ...opts, signal: ctrl.signal });
  } finally {
    clearTimeout(t);
  }
}

async function fetchRedditSub(sub, platformLabel, defaultCat) {
  const url = `https://www.reddit.com/r/${sub}/hot.json?limit=16`;
  const resp = await fetchWithTimeout(url, {
    headers: { 'User-Agent': 'BanaPost-Commerce-Radar/1.0 (+https://bp-studio.chenzhe223.workers.dev)' }
  });
  if (!resp.ok) throw new Error(`Reddit ${sub} HTTP ${resp.status}`);
  const data = await resp.json();
  const children = data?.data?.children || [];
  const out = [];
  for (const ch of children) {
    const p = ch?.data;
    if (!p || p.stickied || !p.title) continue;
    const score = Number(p.score || 0);
    const comments = Number(p.num_comments || 0);
    const hotScore = Math.min(99, Math.max(55, Math.round(58 + Math.log10(score + 10) * 11 + Math.log10(comments + 5) * 4)));
    const cls = classifyProduct(p.title, p.selftext || '', defaultCat);
    let imgUrl = '';
    const prevUrl = p.preview?.images?.[0]?.source?.url;
    if (prevUrl && prevUrl.startsWith('http')) {
      imgUrl = prevUrl.replace(/&amp;/g, '&');
    } else if (typeof p.url_overridden_by_dest === 'string' && /\.(jpe?g|png|webp)(\?.*)?$/i.test(p.url_overridden_by_dest)) {
      imgUrl = p.url_overridden_by_dest;
    } else if (typeof p.thumbnail === 'string' && p.thumbnail.startsWith('http')) {
      imgUrl = p.thumbnail.replace(/&amp;/g, '&');
    }
    out.push({
      id: `rd_${sub}_${p.id}`,
      platform: platformLabel,
      source: `Reddit r/${sub}`,
      title: p.title.slice(0, 140),
      summary: `${score} 赞 · ${comments} 讨论${p.selftext ? ' · ' + p.selftext.slice(0, 80) : ''}`,
      url: `https://www.reddit.com${p.permalink}`,
      image: imgUrl,
      hot_score: hotScore,
      category: cls.category,
      festivals: cls.festivals,
      region: 'US/EU',
      fetched_at: new Date().toISOString()
    });
  }
  return out;
}

async function fetchRssFeed(url, platformLabel, sourceName, defaultCat) {
  const resp = await fetchWithTimeout(url, {
    headers: { 'User-Agent': 'BanaPost-Commerce-Radar/1.0 (+https://bp-studio.chenzhe223.workers.dev)' }
  });
  if (!resp.ok) throw new Error(`RSS ${sourceName} HTTP ${resp.status}`);
  const xml = await resp.text();
  const items = [];
  const entryMatches = xml.match(/<(?:item|entry)[\s\S]*?<\/(?:item|entry)>/gi) || [];
  let rank = 0;
  for (const raw of entryMatches.slice(0, 14)) {
    rank++;
    const titleM = raw.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const linkM = raw.match(/<link[^>]*href="([^"]+)"/i) || raw.match(/<link[^>]*>([\s\S]*?)<\/link>/i);
    const descM = raw.match(/<(?:description|summary|content)[^>]*>([\s\S]*?)<\/(?:description|summary|content)>/i);
    const title = stripXml(titleM?.[1] || '');
    if (!title) continue;
    const link = stripXml(linkM?.[1] || '');
    const rawDesc = descM?.[1] || '';
    const imgM = raw.match(/<media:(?:thumbnail|content)[^>]+url="([^"]+)"/i)
      || raw.match(/<enclosure[^>]+url="([^"]+)"[^>]*type="image/i)
      || rawDesc.match(/<img[^>]+src="([^"]+)"/i);
    const imgUrl = imgM?.[1] ? imgM[1].replace(/&amp;/g, '&') : '';
    const summary = stripXml(rawDesc).slice(0, 120);
    const cls = classifyProduct(title, summary, defaultCat);
    items.push({
      id: `rss_${platformLabel}_${rank}_${title.slice(0, 12).replace(/\W/g, '')}`,
      platform: platformLabel,
      source: sourceName,
      title: title.slice(0, 140),
      summary: summary || `${sourceName} 实时飙升榜单 #${rank}`,
      url: link || url,
      image: imgUrl,
      hot_score: Math.max(66, 97 - rank * 2),
      category: cls.category,
      festivals: cls.festivals,
      region: 'Global',
      fetched_at: new Date().toISOString()
    });
  }
  return items;
}

async function buildCommerceRadarPayload() {
  const tasks = [
    fetchRedditSub('BuyItForLife', 'BuyItForLife', '家居保温'),
    fetchRedditSub('shutupandtakemymoney', 'ViralGoods', '旅游文创/纪念品'),
    fetchRedditSub('GiftIdeas', 'GiftTrends', '旅游文创/纪念品'),
    fetchRedditSub('gadgets', 'TechGadgets', '3C数码/AI硬件'),
    fetchRssFeed('https://www.producthunt.com/feed', 'ProductHunt', 'Product Hunt 热榜', '3C数码/AI硬件'),
    fetchRssFeed('https://news.google.com/rss/search?q=Amazon+best+sellers+OR+TikTok+Shop+trending+products+gift&hl=en-US&gl=US&ceid=US:en', 'Amazon/TikTok趋势', 'Google Shopping 畅销趋势', '家居保温'),
    fetchRssFeed('https://news.google.com/rss/search?q=Etsy+trending+gifts+OR+holiday+best+sellers+2026&hl=en-US&gl=US&ceid=US:en', 'Etsy/节日礼赠', 'Etsy 节日热销趋势', '旅游文创/纪念品')
  ];

  const settled = await Promise.allSettled(tasks);
  const all = [];
  const sourceStatus = [];
  const labels = ['r/BuyItForLife', 'r/shutupandtakemymoney', 'r/GiftIdeas', 'r/gadgets', 'ProductHunt', 'Amazon/TikTok趋势', 'Etsy/节日礼赠'];

  settled.forEach((res, idx) => {
    if (res.status === 'fulfilled' && Array.isArray(res.value)) {
      all.push(...res.value);
      sourceStatus.push({ source: labels[idx], ok: true, count: res.value.length });
    } else {
      sourceStatus.push({ source: labels[idx], ok: false, count: 0 });
    }
  });

  // Deduplicate & sort by hot_score
  const seen = new Set();
  const deduped = [];
  for (const it of all.sort((a, b) => b.hot_score - a.hot_score)) {
    const key = it.title.toLowerCase().slice(0, 60);
    if (!seen.has(key)) {
      seen.add(key);
      deduped.push(it);
    }
  }

  // Compute real-time category, festival & platform stats
  const byCategory = {};
  for (const c of CATEGORIES) byCategory[c.id] = { count: 0, scoreSum: 0, avgHot: 0, sharePct: 0 };
  const byFestival = {};
  for (const f of FESTIVAL_RULES) byFestival[f.id] = 0;
  const byPlatform = {};

  for (const it of deduped) {
    if (!byCategory[it.category]) byCategory[it.category] = { count: 0, scoreSum: 0, avgHot: 0, sharePct: 0 };
    byCategory[it.category].count += 1;
    byCategory[it.category].scoreSum += it.hot_score;
    for (const fid of (it.festivals || [])) {
      byFestival[fid] = (byFestival[fid] || 0) + 1;
    }
    byPlatform[it.platform] = (byPlatform[it.platform] || 0) + 1;
  }

  const total = Math.max(1, deduped.length);
  for (const k of Object.keys(byCategory)) {
    const obj = byCategory[k];
    obj.avgHot = obj.count ? Math.round(obj.scoreSum / obj.count) : 0;
    obj.sharePct = Math.round((obj.count / total) * 100);
    delete obj.scoreSum;
  }

  return {
    service: 'BanaPost Commerce & Festival Radar',
    brand: 'By DAVYLAB',
    generated_at: new Date().toISOString(),
    total: deduped.length,
    sources: sourceStatus,
    stats: {
      by_category: byCategory,
      by_festival: byFestival,
      by_platform: byPlatform
    },
    items: deduped.slice(0, 90)
  };
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (url.pathname === '/api/commerce-radar') {
      if (request.method === 'OPTIONS') {
        return new Response(null, { status: 204, headers: CORS_HEADERS });
      }
      const forceRefresh = url.searchParams.get('refresh') === '1';
      const cacheKey = new Request(url.origin + '/api/commerce-radar', { method: 'GET' });
      const cache = caches.default;

      if (!forceRefresh) {
        const cached = await cache.match(cacheKey);
        if (cached) return cached;
      }

      try {
        const payload = await buildCommerceRadarPayload();
        const response = new Response(JSON.stringify(payload), {
          status: 200,
          headers: {
            ...CORS_HEADERS,
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'public, max-age=1800'
          }
        });
        ctx.waitUntil(cache.put(cacheKey, response.clone()));
        return response;
      } catch (err) {
        return new Response(JSON.stringify({ error: String(err), items: [] }), {
          status: 500,
          headers: { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' }
        });
      }
    }

    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }
    return new Response('Not found', { status: 404 });
  }
};
