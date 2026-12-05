import {
  Priority,
  Sentiment,
  Severity,
  TOPIC_CATALOG_SEED,
} from '../types.js';

export interface AiAnalysisOutput {
  analysisStatus: 'COMPLETED' | 'SKIPPED_RATING_ONLY';
  aiProvider: string;
  aiModel: string;
  promptVersion: string;
  sentiment: Sentiment;
  severity: Severity;
  priority: Priority;
  summaryVi: string;
  extractedIssues: string[];
  suggestedAction: string;
  suggestedReply: string;
  confidenceScore: number;
  detectedLanguage: string;
  normalizedComment: string | null;
  topics: Array<{
    topicId: string;
    topicSentiment: Sentiment;
    evidenceSnippet: string | null;
  }>;
}

export const AI_GUARDRAIL_DISCLAIMER =
  'Nhận định sơ bộ của AI chỉ mang tính tham khảo hỗ trợ CSKH. Không tự động kết luận lỗi cá nhân nhân viên khi chưa xác minh thực tế (PMS, camera, sổ giao ca).';

/**
 * Strip Google's auto-translation prefix "(Translated by Google) ... (Original) ..."
 */
export function normalizeGoogleComment(rawComment: string | null): {
  normalized: string | null;
  detectedLanguage: string;
  translatedSnippet: string | null;
} {
  if (!rawComment || rawComment.trim() === '') {
    return { normalized: null, detectedLanguage: 'none', translatedSnippet: null };
  }

  let normalized = rawComment.trim();
  let translatedSnippet: string | null = null;

  const originalMarker = '(Original)';
  const translatedMarker = '(Translated by Google)';
  if (normalized.includes(originalMarker)) {
    const parts = normalized.split(originalMarker);
    translatedSnippet = parts[0].replace(translatedMarker, '').trim();
    normalized = parts.slice(1).join(originalMarker).trim();
  } else if (normalized.startsWith(translatedMarker)) {
    normalized = normalized.replace(translatedMarker, '').trim();
  }

  // Simple language detection for Vietnamese / Korean / Chinese / English
  const hasKorean = /[\uAC00-\uD7AF]/.test(normalized);
  const hasChinese = /[\u4E00-\u9FFF]/.test(normalized);
  const hasVietnamese = /[àáảãạăắằẳẵặâấầẩẫậđèéẻẽẹêếềểễệìíỉĩịòóỏõọôốồổỗộơớờởỡợùúủũụưứừửữựỳýỷỹỵ]/i.test(normalized);

  let detectedLanguage = 'en';
  if (hasKorean) detectedLanguage = 'ko';
  else if (hasChinese) detectedLanguage = 'zh';
  else if (hasVietnamese) detectedLanguage = 'vi';

  return { normalized, detectedLanguage, translatedSnippet };
}

interface TopicKeywordRule {
  topicCode: string;
  keywords: string[];
  issueLabel: string;
  checkHint: string;
}

const TOPIC_RULES: TopicKeywordRule[] = [
  {
    topicCode: 'STAFF_ATTITUDE',
    keywords: ['lễ tân', 'nhân viên', 'thái độ', 'cộc lốc', 'thô lỗ', 'nhiệt tình', 'thân thiện', 'staff', 'reception', 'rude', 'friendly', '친절', '불친절', '服务态度'],
    issueLabel: 'Phản ánh liên quan đến giao tiếp / thái độ phục vụ của nhân sự tại cơ sở',
    checkHint: 'Bộ phận Lễ tân / Quản lý khách sạn đối chiếu sổ giao ca và camera quầy lễ tân tại thời điểm khách lưu trú để xác minh khách quan',
  },
  {
    topicCode: 'CLEANLINESS',
    keywords: ['bẩn', 'mùi hôi', 'ẩm mốc', 'tóc', 'ga giường', 'dơ', 'sạch sẽ', 'vệ sinh', 'clean', 'dirty', 'smell', 'stain', 'mold', '청결', '더러', '脏'],
    issueLabel: 'Phản ánh về tình trạng vệ sinh phòng / mùi không khí / đồ vải',
    checkHint: 'Bộ phận Buồng phòng kiểm tra checklist dọn phòng và thực trạng phòng liên quan để xác minh và xử lý khắc phục',
  },
  {
    topicCode: 'EQUIPMENT',
    keywords: ['điều hòa', 'máy lạnh', 'nước nóng', 'wifi', 'thang máy', 'tivi', 'vòi sen', 'hỏng', 'không mát', 'aircon', 'ac', 'hot water', 'elevator', 'broken', '에어컨', '空调'],
    issueLabel: 'Phản ánh về trang thiết bị trong phòng hoặc khu vực chung gặp trục trặc',
    checkHint: 'Bộ phận Kỹ thuật kiểm tra thiết bị tại số phòng tương ứng và ghi nhận biên bản bảo trì/khắc phục',
  },
  {
    topicCode: 'ROOM_QUALITY',
    keywords: ['phòng cũ', 'phòng nhỏ', 'xuống cấp', 'đệm cứng', 'giường', 'phòng đẹp', 'rộng rãi', 'chất lượng phòng', 'room', 'bed', 'small', 'spacious', '방'],
    issueLabel: 'Phản ánh về chất lượng không gian, diện tích hoặc nội thất phòng nghỉ',
    checkHint: 'Quản lý khách sạn ghi nhận phản hồi về hạng phòng để rà soát chất lượng cơ sở vật chất và mô tả hình ảnh khi đặt phòng',
  },
  {
    topicCode: 'PRICING',
    keywords: ['giá', 'đắt', 'hợp lý', 'phụ thu', 'giá phòng', 'price', 'expensive', 'value', 'reasonable', '가격'],
    issueLabel: 'Phản ánh về mức giá phòng hoặc chính sách phụ thu',
    checkHint: 'Bộ phận Đặt phòng / Kinh doanh đối chiếu bảng giá áp dụng và thông tin công bố tại thời điểm đặt phòng',
  },
  {
    topicCode: 'CHECKIN_CHECKOUT',
    keywords: ['nhận phòng', 'trả phòng', 'check-in', 'check in', 'check-out', 'check out', 'chờ lâu', 'thủ tục', 'nhanh chóng', '체크인'],
    issueLabel: 'Phản ánh về quy trình và thời gian làm thủ tục nhận/trả phòng',
    checkHint: 'Bộ phận Lễ tân kiểm tra thời điểm khách đến/đi trên phần mềm PMS để xác minh nguyên nhân chờ đợi (nếu có)',
  },
  {
    topicCode: 'BOOKING',
    keywords: ['đặt phòng', 'booking', 'agoda', 'traveloka', 'hủy phòng', 'sai hạng phòng', 'hết phòng', 'reservation', 'overbooked', '예약'],
    issueLabel: 'Phản ánh về sai lệch thông tin đặt phòng / kênh OTA',
    checkHint: 'Bộ phận Đặt phòng kiểm tra mã xác nhận đặt phòng trên hệ thống PMS và kênh OTA để làm rõ nguyên nhân',
  },
  {
    topicCode: 'PAYMENT',
    keywords: ['thanh toán', 'hóa đơn', 'vat', 'chuyển khoản', 'tiền cọc', 'hoàn tiền', 'trừ tiền', 'payment', 'invoice', 'refund', 'deposit', 'double charge'],
    issueLabel: 'Phản ánh liên quan đến thanh toán, đặt cọc, hoàn tiền hoặc xuất hóa đơn',
    checkHint: 'Bộ phận Kế toán và Lễ tân đối chiếu sao kê, phiếu thu/chi và lịch sử giao dịch trên PMS để xác minh chính xác',
  },
  {
    topicCode: 'NOISE',
    keywords: ['ồn', 'cách âm', 'tiếng ồn', 'sửa chữa', 'mất ngủ', 'yên tĩnh', 'noise', 'noisy', 'loud', 'soundproof', '소음'],
    issueLabel: 'Phản ánh về tiếng ồn hoặc khả năng cách âm ảnh hưởng giấc ngủ',
    checkHint: 'Quản lý khách sạn kiểm tra khu vực tầng/phòng liên quan và lịch thi công/bảo trì (nếu có) tại thời điểm khách ở',
  },
  {
    topicCode: 'LOCATION',
    keywords: ['vị trí', 'trung tâm', 'gần phố cổ', 'tiện đi lại', 'ngõ nhỏ', 'đậu xe', 'đỗ xe', 'location', 'central', 'parking', '위치'],
    issueLabel: 'Nhận xét về vị trí địa lý, giao thông hoặc chỗ đỗ xe của khách sạn',
    checkHint: 'Quản lý khách sạn ghi nhận phản hồi để tư vấn hướng dẫn đường đi/bãi gửi xe rõ ràng hơn trước khi khách đến',
  },
  {
    topicCode: 'SERVICES_AMENITIES',
    keywords: ['ăn sáng', 'buffet', 'bữa sáng', 'giặt là', 'hồ bơi', 'bể bơi', 'dịch vụ', 'tiện ích', 'breakfast', 'amenities', 'laundry', '조식'],
    issueLabel: 'Phản ánh về dịch vụ bổ sung và tiện ích đi kèm (ăn sáng, giặt là...)',
    checkHint: 'Bộ phận CSKH phối hợp bộ phận F&B / Dịch vụ tại cơ sở rà soát chất lượng phục vụ theo khung giờ khách sử dụng',
  },
];

const CRISIS_KEYWORDS = [
  'mất đồ', 'mất tiền', 'mất tài sản', 'trộm', 'ngộ độc', 'an toàn', 'an ninh',
  'lừa đảo', 'gian lận', 'báo công an', 'báo chí', 'phốt', 'đe dọa', 'đánh nhau',
  'stolen', 'theft', 'scam', 'fraud', 'unsafe', 'food poisoning', 'police', 'double charge',
];

const NEGATIVE_KEYWORDS = [
  'tệ', 'kém', 'bẩn', 'hỏng', 'mùi hôi', 'thô lỗ', 'cộc lốc', 'ồn', 'chờ lâu', 'thất vọng',
  'không bao giờ quay lại', 'quá đắt', 'sai hạng phòng', 'ẩm mốc', 'không mát', 'mất đồ',
  'terrible', 'bad', 'dirty', 'rude', 'broken', 'noisy', 'disappointed', 'worst', 'horrible',
  '불친절', '더러', '소음', '최악', '脏', '差',
];

const POSITIVE_KEYWORDS = [
  'tuyệt vời', 'sạch sẽ', 'nhiệt tình', 'thân thiện', 'hài lòng', 'chu đáo', 'thoải mái',
  'rất tốt', 'đáng tiền', 'tiện lợi', 'nhanh chóng', 'sẽ quay lại', 'ngon',
  'great', 'excellent', 'clean', 'friendly', 'comfortable', 'wonderful', 'helpful', 'good',
  '친절', '깨끗', '좋았', '满意',
];

/**
 * Guardrail validator: ensures AI text NEVER asserts staff fault without verification
 */
function enforceNonAccusatoryGuardrail(text: string): string {
  const forbiddenPatterns = [
    /nhân viên (đã )?(sai|có lỗi|vi phạm)/gi,
    /kỷ luật nhân viên/gi,
    /lỗi hoàn toàn thuộc về/gi,
  ];
  let safe = text;
  for (const p of forbiddenPatterns) {
    safe = safe.replace(p, 'cần xác minh thực tế từ các bộ phận liên quan');
  }
  return safe;
}

export function analyzeReviewWithAi(params: {
  starRating: number | null;
  rawComment: string | null;
  hotelName: string;
  reviewerName: string;
}): AiAnalysisOutput {
  const { normalized, detectedLanguage, translatedSnippet } = normalizeGoogleComment(params.rawComment);
  const stars = params.starRating ?? 3;
  const guestLabel = params.reviewerName && params.reviewerName !== 'Ẩn danh'
    ? `Quý khách ${params.reviewerName}`
    : 'Quý khách';

  // Rule 1: Rating-only reviews (empty comment) — do not hallucinate issues
  if (!normalized) {
    const sentiment: Sentiment = stars >= 4 ? 'POSITIVE' : stars === 3 ? 'NEUTRAL' : 'NEGATIVE';
    const severity: Severity = stars <= 2 ? 'MEDIUM' : 'LOW';
    const priority: Priority = stars <= 2 ? 'P3' : 'P4';
    const summaryVi =
      stars >= 4
        ? `Khách hàng đánh giá ${stars}/5 sao (không kèm nội dung bình luận).`
        : `Khách hàng chấm ${stars}/5 sao nhưng không để lại nội dung chi tiết.`;
    const suggestedAction =
      stars <= 2
        ? 'Đánh giá sao thấp không kèm chữ. Đề xuất CSKH gửi phản hồi thiện chí mời khách chia sẻ thêm thông tin để kiểm tra và hỗ trợ.'
        : 'Đánh giá tích cực không có nội dung phản ánh. Có thể gửi lời cảm ơn chuẩn hóa hoặc đánh dấu không cần mở phiếu xử lý.';
    const suggestedReply =
      stars >= 4
        ? `Kính chào ${guestLabel}, Khách sạn ${params.hotelName} chân thành cảm ơn Quý khách đã dành thời gian đánh giá ${stars} sao cho chúng tôi. Rất hân hạnh được đón tiếp Quý khách trong những chuyến đi tiếp theo. Trân trọng, Bộ phận CSKH A25 Hotel.`
        : `Kính chào ${guestLabel}, Khách sạn ${params.hotelName} rất tiếc khi trải nghiệm vừa qua chưa đạt kỳ vọng của Quý khách. Vì đánh giá chưa có thông tin chi tiết, kính mong Quý khách chia sẻ thêm qua hotline CSKH A25 để chúng tôi kiểm tra và cải thiện chất lượng phục vụ. Trân trọng.`;

    return {
      analysisStatus: 'SKIPPED_RATING_ONLY',
      aiProvider: 'a25_mock_ai_adapter',
      aiModel: 'gemini-flash-compatible-v1',
      promptVersion: 'a25-prompt-v1.0',
      sentiment,
      severity,
      priority,
      summaryVi,
      extractedIssues: [],
      suggestedAction,
      suggestedReply,
      confidenceScore: 0.99,
      detectedLanguage: 'none',
      normalizedComment: null,
      topics: [],
    };
  }

  const combinedText = `${normalized} ${translatedSnippet ?? ''}`.toLowerCase();

  // Detect crisis / negative / positive signals
  const crisisHit = CRISIS_KEYWORDS.some((kw) => combinedText.includes(kw));
  const negCount = NEGATIVE_KEYWORDS.filter((kw) => combinedText.includes(kw)).length;
  const posCount = POSITIVE_KEYWORDS.filter((kw) => combinedText.includes(kw)).length;

  let sentiment: Sentiment;
  if (crisisHit || stars <= 2 || (negCount >= 2 && negCount > posCount)) {
    sentiment = 'NEGATIVE';
  } else if (stars >= 4 && negCount === 0) {
    sentiment = 'POSITIVE';
  } else if (stars >= 4 && negCount > 0 && posCount > 0) {
    sentiment = 'NEUTRAL'; // Mixed review: e.g., 4-5 stars with a complaint
  } else if (stars === 3) {
    sentiment = negCount > posCount ? 'NEGATIVE' : 'NEUTRAL';
  } else {
    sentiment = posCount > negCount ? 'POSITIVE' : 'NEUTRAL';
  }

  // Match standardized 12 topics (multi-label)
  const matchedRules = TOPIC_RULES.filter((rule) =>
    rule.keywords.some((kw) => combinedText.includes(kw))
  );

  const topics: AiAnalysisOutput['topics'] = [];
  const extractedIssues: string[] = [];
  const actionHints: string[] = [];

  for (const rule of matchedRules) {
    const catalogItem = TOPIC_CATALOG_SEED.find((t) => t.code === rule.topicCode);
    if (!catalogItem) continue;
    // Per-topic sentiment approximation
    const topicSentiment: Sentiment =
      sentiment === 'POSITIVE'
        ? 'POSITIVE'
        : sentiment === 'NEGATIVE' && posCount === 0
          ? 'NEGATIVE'
          : negCount > 0 && ['CLEANLINESS', 'EQUIPMENT', 'NOISE', 'PAYMENT', 'BOOKING', 'STAFF_ATTITUDE'].includes(rule.topicCode)
            ? 'NEGATIVE'
            : sentiment;

    topics.push({
      topicId: catalogItem.id,
      topicSentiment,
      evidenceSnippet: normalized.slice(0, 120),
    });

    if (topicSentiment !== 'POSITIVE') {
      extractedIssues.push(rule.issueLabel);
      actionHints.push(rule.checkHint);
    }
  }

  // Fallback topic "Vấn đề khác" if none matched
  if (topics.length === 0) {
    const otherTopic = TOPIC_CATALOG_SEED.find((t) => t.code === 'OTHER')!;
    topics.push({
      topicId: otherTopic.id,
      topicSentiment: sentiment,
      evidenceSnippet: normalized.slice(0, 120),
    });
    if (sentiment === 'NEGATIVE') {
      extractedIssues.push('Khách hàng bày tỏ sự chưa hài lòng chung, cần đọc nguyên văn để phân loại chi tiết');
      actionHints.push('CSKH đọc kỹ nguyên văn đánh giá và trao đổi với Quản lý khách sạn để xác minh thông tin lưu trú');
    }
  }

  // Severity & Priority calculation
  let severity: Severity = 'LOW';
  let priority: Priority = 'P4';
  if (crisisHit) {
    severity = 'CRITICAL';
    priority = 'P1';
  } else if (sentiment === 'NEGATIVE' && (stars <= 2 || extractedIssues.length >= 2)) {
    severity = 'HIGH';
    priority = 'P2';
  } else if (sentiment === 'NEGATIVE' || sentiment === 'NEUTRAL') {
    severity = 'MEDIUM';
    priority = 'P3';
  }

  const topicNames = topics
    .map((t) => TOPIC_CATALOG_SEED.find((c) => c.id === t.topicId)?.nameVi)
    .filter(Boolean)
    .join(', ');

  const langTag =
    detectedLanguage === 'ko'
      ? '[Tiếng Hàn] '
      : detectedLanguage === 'zh'
        ? '[Tiếng Trung] '
        : detectedLanguage === 'en'
          ? '[Tiếng Anh] '
          : '';

  const summaryVi =
    sentiment === 'POSITIVE'
      ? `${langTag}Khách đánh giá tích cực (${stars}★), ghi nhận hài lòng về: ${topicNames}.`
      : sentiment === 'NEGATIVE'
        ? `${langTag}Khách phản ánh chưa hài lòng (${stars}★) liên quan đến: ${topicNames}.${crisisHit ? ' [Cảnh báo mức độ khẩn cấp]' : ''}`
        : `${langTag}Khách có nhận xét trung lập / góp ý (${stars}★) về: ${topicNames}.`;

  const rawSuggestedAction =
    actionHints.length > 0
      ? `Nhận định sơ bộ cần xác minh: ${actionHints.slice(0, 2).join('; ')}. Sau khi có kết quả đối chiếu thực tế, CSKH hoàn thiện phản hồi trình duyệt.`
      : 'Đánh giá tích cực. CSKH xem xét gửi lời cảm ơn chuẩn hóa tới khách hàng sau khi được phê duyệt.';

  const suggestedAction = enforceNonAccusatoryGuardrail(rawSuggestedAction);

  let suggestedReply: string;
  if (sentiment === 'POSITIVE') {
    suggestedReply = `Kính chào ${guestLabel}, Khách sạn ${params.hotelName} chân thành cảm ơn những lời khen và đánh giá ${stars} sao của Quý khách. Sự hài lòng của Quý khách là động lực lớn để tập thể A25 Hotel không ngừng nâng cao chất lượng dịch vụ. Rất mong sớm được đón tiếp Quý khách quay trở lại! Trân trọng, Bộ phận CSKH A25 Hotel.`;
  } else if (priority === 'P1') {
    suggestedReply = `Kính chào ${guestLabel}, Khách sạn ${params.hotelName} xin chân thành xin lỗi vì trải nghiệm không mong muốn mà Quý khách vừa phản ánh. Ban Quản lý cơ sở và Bộ phận CSKH A25 đang khẩn trương kiểm tra, đối chiếu toàn bộ thông tin liên quan để làm rõ sự việc. Kính mong Quý khách liên hệ trực tiếp hotline CSKH A25 hoặc để lại thông tin đặt phòng để chúng tôi hỗ trợ xử lý thỏa đáng trong thời gian sớm nhất. Trân trọng.`;
  } else {
    suggestedReply = `Kính chào ${guestLabel}, cảm ơn Quý khách đã dành thời gian chia sẻ góp ý về kỳ lưu trú tại ${params.hotelName}. Chúng tôi rất tiếc về những điểm chưa mang lại sự thoải mái cho Quý khách liên quan đến ${topicNames.toLowerCase()}. Bộ phận CSKH đã chuyển thông tin tới cơ sở để kiểm tra thực tế và khắc phục kịp thời. Hy vọng A25 Hotel sẽ có cơ hội phục vụ Quý khách tốt hơn trong lần lưu trú tới. Trân trọng.`;
  }

  return {
    analysisStatus: 'COMPLETED',
    aiProvider: 'a25_mock_ai_adapter',
    aiModel: 'gemini-flash-compatible-v1',
    promptVersion: 'a25-prompt-v1.0',
    sentiment,
    severity,
    priority,
    summaryVi,
    extractedIssues,
    suggestedAction,
    suggestedReply,
    confidenceScore: crisisHit ? 0.94 : matchedRules.length > 0 ? 0.89 : 0.78,
    detectedLanguage,
    normalizedComment: normalized,
    topics,
  };
}
