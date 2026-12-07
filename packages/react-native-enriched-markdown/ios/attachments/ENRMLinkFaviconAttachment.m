#import "ENRMLinkFaviconAttachment.h"
#import "ENRMImageDownloader.h"
#import "ENRMLinkPillIconCache.h"
#import "ENRMSpoilerTapUtils.h"
#import "RuntimeKeys.h"
#import <objc/runtime.h>

#if !TARGET_OS_OSX

static const CGFloat kFaviconSizeRatio = 0.82;
static const CGFloat kFaviconLeadingGapRatio = 0.10;
static const CGFloat kFaviconTrailingGapRatio = 0.20;
static const CGFloat kFaviconVerticalNudgeRatio = 0.07;
static const CGFloat kFaviconMinSide = 9.0;

static BOOL ENRMIsIPv4Hostname(NSString *host)
{
  NSArray<NSString *> *parts = [host componentsSeparatedByString:@"."];
  if (parts.count != 4)
    return NO;
  for (NSString *part in parts) {
    if (part.length == 0 || part.length > 3)
      return NO;
    for (NSUInteger i = 0; i < part.length; i++) {
      unichar c = [part characterAtIndex:i];
      if (c < '0' || c > '9')
        return NO;
    }
  }
  return YES;
}

static BOOL ENRMIsPublicWebsiteHostname(NSString *host)
{
  if (host.length == 0 || ![host containsString:@"."])
    return NO;
  if ([host containsString:@":"] || [host hasPrefix:@"["] || ENRMIsIPv4Hostname(host))
    return NO;
  static NSArray<NSString *> *suffixes;
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    suffixes = @[
      @".localhost", @".local", @".internal", @".lan", @".home", @".home.arpa", @".corp", @".invalid", @".test",
    ];
  });
  for (NSString *suffix in suffixes) {
    if ([host hasSuffix:suffix])
      return NO;
  }
  return YES;
}

NSString *ENRMResolveLinkFaviconURL(NSString *linkUrl, NSString *urlTemplate, BOOL *outIsWebsite)
{
  if (outIsWebsite)
    *outIsWebsite = NO;
  NSString *trimmed = [linkUrl stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
  if (trimmed.length == 0)
    return nil;

  NSString *lower = trimmed.lowercaseString;
  NSString *candidate = nil;
  if ([lower hasPrefix:@"https://"] || [lower hasPrefix:@"http://"]) {
    candidate = trimmed;
  } else if ([lower hasPrefix:@"www."]) {
    candidate = [@"https://" stringByAppendingString:trimmed];
  } else {
    return nil;
  }

  NSURLComponents *components = [NSURLComponents componentsWithString:candidate];
  NSString *scheme = components.scheme.lowercaseString;
  if (![scheme isEqualToString:@"http"] && ![scheme isEqualToString:@"https"])
    return nil;

  NSString *host = components.host.lowercaseString;
  while ([host hasSuffix:@"."]) {
    host = [host substringToIndex:host.length - 1];
  }
  if (host.length == 0)
    return nil;

  if (outIsWebsite)
    *outIsWebsite = YES;
  if (urlTemplate.length == 0 || !ENRMIsPublicWebsiteHostname(host))
    return nil;

  static NSCharacterSet *queryValueAllowed;
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    NSMutableCharacterSet *allowed = [NSCharacterSet.URLQueryAllowedCharacterSet mutableCopy];
    [allowed removeCharactersInString:@"&=?+#"];
    queryValueAllowed = [allowed copy];
  });
  NSString *encodedHost = [host stringByAddingPercentEncodingWithAllowedCharacters:queryValueAllowed] ?: host;
  return [urlTemplate stringByReplacingOccurrencesOfString:@"{host}" withString:encodedHost];
}

@interface ENRMLinkFaviconAppearance : NSObject
@property (nonatomic, strong, nullable) UIImage *icon;
@property (nonatomic, strong) UIColor *fallbackColor;
@property (nonatomic, assign) CGFloat side;
@property (nonatomic, assign) CGFloat gap;
@property (nonatomic, assign) UIUserInterfaceStyle interfaceStyle;
@end

@implementation ENRMLinkFaviconAppearance
- (NSUInteger)hash
{
  return (NSUInteger)_icon ^ _fallbackColor.hash ^ (NSUInteger)(_side * 31 + _gap) ^ (NSUInteger)_interfaceStyle;
}

- (BOOL)isEqual:(id)object
{
  if (![object isKindOfClass:ENRMLinkFaviconAppearance.class])
    return NO;
  ENRMLinkFaviconAppearance *other = object;
  return _icon == other->_icon && [_fallbackColor isEqual:other->_fallbackColor] && _side == other->_side &&
         _gap == other->_gap && _interfaceStyle == other->_interfaceStyle;
}
@end

static NSCache<ENRMLinkFaviconAppearance *, UIImage *> *ENRMRenderedLinkFavicons(void)
{
  static NSCache<ENRMLinkFaviconAppearance *, UIImage *> *rendered;
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    rendered = [NSCache new];
    rendered.countLimit = 256;
    rendered.totalCostLimit = 4 * 1024 * 1024;
  });
  return rendered;
}

static UIImage *ENRMClearFaviconImage(void)
{
  static UIImage *clear;
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    UIGraphicsImageRendererFormat *format = [UIGraphicsImageRendererFormat preferredFormat];
    format.opaque = NO;
    clear = [[[UIGraphicsImageRenderer alloc] initWithSize:CGSizeMake(1, 1) format:format]
        imageWithActions:^(UIGraphicsImageRendererContext *context){}];
  });
  return clear;
}

static void ENRMDrawFallbackGlobe(CGContextRef ctx, CGRect rect, UIColor *color)
{
  CGFloat side = MIN(rect.size.width, rect.size.height);
  CGFloat lineWidth = MAX(1.1, side * 0.085);
  CGRect circleRect = CGRectInset(rect, lineWidth, lineWidth);
  CGFloat cx = CGRectGetMidX(circleRect);
  CGFloat cy = CGRectGetMidY(circleRect);
  CGFloat r = circleRect.size.width / 2.0;

  CGContextSaveGState(ctx);
  CGContextSetStrokeColorWithColor(ctx, color.CGColor);
  CGContextSetLineWidth(ctx, lineWidth);
  CGContextSetLineCap(ctx, kCGLineCapRound);
  CGContextSetLineJoin(ctx, kCGLineJoinRound);

  // Outer globe circle
  CGContextStrokeEllipseInRect(ctx, circleRect);
  // Horizontal equator line
  CGContextMoveToPoint(ctx, CGRectGetMinX(circleRect), cy);
  CGContextAddLineToPoint(ctx, CGRectGetMaxX(circleRect), cy);
  CGContextStrokePath(ctx);
  // Inner vertical meridian ellipse
  CGRect meridianRect = CGRectMake(cx - r * 0.44, CGRectGetMinY(circleRect), r * 0.88, circleRect.size.height);
  CGContextStrokeEllipseInRect(ctx, meridianRect);

  CGContextRestoreGState(ctx);
}

@implementation ENRMLinkFaviconAttachment {
  UIFont *_font;
  UIColor *_fallbackColor;
  UIImage *_icon;
  __weak NSTextContainer *_textContainer;
}

- (instancetype)initWithFaviconUri:(NSString *)faviconUri
                     fallbackColor:(UIColor *)fallbackColor
                              font:(UIFont *)font
                    requestHeaders:(NSDictionary<NSString *, NSString *> *)requestHeaders
{
  self = [super initWithData:nil ofType:nil];
  if (self) {
    _font = font ?: [UIFont systemFontOfSize:16];
    _fallbackColor = fallbackColor ?: UIColor.secondaryLabelColor;
    [self resolveIcon:faviconUri requestHeaders:requestHeaders];
  }
  return self;
}

- (void)resolveIcon:(NSString *)faviconUri requestHeaders:(NSDictionary<NSString *, NSString *> *)requestHeaders
{
  if (faviconUri.length == 0)
    return;
  _icon = ENRMLoadLinkPillIcon(faviconUri) ?: ENRMCachedLinkPillIcon(faviconUri, requestHeaders);
  if (_icon || ENRMLinkPillIconDidFail(faviconUri, requestHeaders))
    return;
  __weak typeof(self) weakSelf = self;
  ENRMLoadLinkPillIconAsync(faviconUri, requestHeaders, ^(UIImage *icon) { [weakSelf iconDidSettle:icon]; });
}

- (void)adoptFont:(UIFont *)font
{
  if (!font || [font isEqual:_font])
    return;
  _font = font;
}

- (CGFloat)iconSide
{
  return MAX(kFaviconMinSide, round(_font.pointSize * kFaviconSizeRatio));
}

- (CGFloat)iconLeadingGap
{
  return round(_font.pointSize * kFaviconLeadingGapRatio);
}

- (CGFloat)iconTrailingGap
{
  return round(_font.pointSize * kFaviconTrailingGapRatio);
}

- (CGRect)attachmentBoundsForTextContainer:(NSTextContainer *)container
                      proposedLineFragment:(CGRect)lineFragment
                             glyphPosition:(CGPoint)position
                            characterIndex:(NSUInteger)characterIndex
{
  if (container)
    _textContainer = container;
  CGFloat side = self.iconSide;
  CGFloat totalWidth = self.iconLeadingGap + side + self.iconTrailingGap;
  // Center vertically against cap-height with slight upward optical nudge.
  CGFloat y = (_font.capHeight - side) / 2.0 + _font.pointSize * kFaviconVerticalNudgeRatio;
  return CGRectMake(0, y, totalWidth, side);
}

- (UIImage *)imageForBounds:(CGRect)bounds textContainer:(NSTextContainer *)container characterIndex:(NSUInteger)index
{
  if (bounds.size.width <= 0 || bounds.size.height <= 0)
    return nil;
  if (container) {
    _textContainer = container;
    NSTextStorage *storage = container.layoutManager.textStorage;
    if (index < storage.length && [storage attribute:SpoilerAttributeName atIndex:index effectiveRange:NULL])
      return ENRMClearFaviconImage();
  }

  CGFloat side = self.iconSide;
  CGFloat leadingGap = self.iconLeadingGap;
  CGFloat trailingGap = self.iconTrailingGap;
  CGFloat totalGap = leadingGap + trailingGap;
  UIUserInterfaceStyle interfaceStyle = UITraitCollection.currentTraitCollection.userInterfaceStyle;
  ENRMLinkFaviconAppearance *appearance = [ENRMLinkFaviconAppearance new];
  appearance.icon = _icon;
  appearance.fallbackColor = _fallbackColor;
  appearance.side = side;
  appearance.gap = totalGap;
  appearance.interfaceStyle = interfaceStyle;
  UIImage *rendered = [ENRMRenderedLinkFavicons() objectForKey:appearance];
  if (rendered)
    return rendered;

  CGSize canvasSize = CGSizeMake(leadingGap + side + trailingGap, side);
  UIGraphicsImageRendererFormat *format = [UIGraphicsImageRendererFormat preferredFormat];
  format.opaque = NO;
  UIGraphicsImageRenderer *renderer = [[UIGraphicsImageRenderer alloc] initWithSize:canvasSize format:format];
  UIImage *image = [renderer imageWithActions:^(UIGraphicsImageRendererContext *context) {
    CGRect slot = CGRectMake(leadingGap, 0, side, side);
    if (_icon && _icon.size.width > 0 && _icon.size.height > 0) {
      CGContextSaveGState(context.CGContext);
      [[UIBezierPath bezierPathWithRoundedRect:slot cornerRadius:MIN(2.5, side * 0.2)] addClip];
      CGFloat scale = side / MAX(_icon.size.width, _icon.size.height);
      CGSize drawSize = CGSizeMake(_icon.size.width * scale, _icon.size.height * scale);
      CGRect drawRect = CGRectMake(leadingGap + (side - drawSize.width) / 2.0, (side - drawSize.height) / 2.0,
                                   drawSize.width, drawSize.height);
      [_icon drawInRect:drawRect];
      CGContextRestoreGState(context.CGContext);
    } else {
      ENRMDrawFallbackGlobe(context.CGContext, slot, _fallbackColor);
    }
  }];
  [ENRMRenderedLinkFavicons() setObject:image forKey:appearance cost:ENRMImageByteCost(image)];
  return image;
}

- (void)iconDidSettle:(UIImage *)icon
{
  if (!icon)
    return;
  _icon = icon;
  if (self.onIconLoaded)
    self.onIconLoaded();

  NSTextContainer *container = _textContainer;
  UITextView *textView = container ? objc_getAssociatedObject(container, kTextViewKey) : nil;
  if (!textView)
    return;
  NSRange range = [self rangeInText:textView.textStorage];
  if (range.location == NSNotFound)
    return;
  // The slot width never changes, so display invalidation alone redraws the loaded favicon.
  [textView.layoutManager invalidateDisplayForCharacterRange:range];
}

- (NSRange)rangeInText:(NSAttributedString *)text
{
  __block NSRange found = NSMakeRange(NSNotFound, 0);
  [text enumerateAttribute:NSAttachmentAttributeName
                   inRange:NSMakeRange(0, text.length)
                   options:NSAttributedStringEnumerationLongestEffectiveRangeNotRequired
                usingBlock:^(id value, NSRange range, BOOL *stop) {
                  if (value == self) {
                    found = range;
                    *stop = YES;
                  }
                }];
  return found;
}

@end

#endif
