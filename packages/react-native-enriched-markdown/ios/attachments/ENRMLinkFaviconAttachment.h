#pragma once
#import "ENRMUIKit.h"

#if !TARGET_OS_OSX

NS_ASSUME_NONNULL_BEGIN

/**
 * Resolves a Markdown link URL into a favicon image URL using `urlTemplate` (containing `{host}`).
 * Sets `*outIsWebsite` to YES for http/https/www links and NO for paths, mailto, or custom schemes.
 * Returns nil when the link is not a website, when `urlTemplate` is empty, or when the host is
 * non-public (localhost, IP literal, private/local suffix) so callers draw the fallback globe.
 */
FOUNDATION_EXPORT NSString *_Nullable ENRMResolveLinkFaviconURL(NSString *linkUrl, NSString *_Nullable urlTemplate,
                                                                BOOL *outIsWebsite);

/**
 * Leading inline favicon attachment for website links. Occupies a fixed square slot plus trailing
 * gap so async favicon loads only invalidate display and never reflow text. Draws a themed vector
 * globe while loading, on load failure, or for non-public hosts.
 */
@interface ENRMLinkFaviconAttachment : NSTextAttachment
/// Called on the main thread when an asynchronously loaded favicon settles (used by table cells).
@property (nonatomic, copy, nullable) void (^onIconLoaded)(void);

- (instancetype)initWithFaviconUri:(nullable NSString *)faviconUri
                     fallbackColor:(nullable UIColor *)fallbackColor
                              font:(nullable UIFont *)font
                    requestHeaders:(nullable NSDictionary<NSString *, NSString *> *)requestHeaders;

- (void)adoptFont:(nullable UIFont *)font;
@end

NS_ASSUME_NONNULL_END
#endif
