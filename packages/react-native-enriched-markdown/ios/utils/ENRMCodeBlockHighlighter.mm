#import "ENRMCodeBlockHighlighter.h"
#include "CodeBlockHighlighter.hpp"
#import "ENRMUIKit.h"
#import "StyleConfig.h"
#include <list>
#include <mutex>
#include <string>
#include <unordered_map>
#include <utility>
#include <vector>

namespace {

struct HighlightCacheKey {
  std::string language;
  std::string code;

  bool operator==(const HighlightCacheKey &other) const
  {
    return language == other.language && code == other.code;
  }
};

struct HighlightCacheKeyHash {
  size_t operator()(const HighlightCacheKey &key) const
  {
    size_t h1 = std::hash<std::string>{}(key.language);
    size_t h2 = std::hash<std::string>{}(key.code);
    return h1 ^ (h2 + 0x9e3779b97f4a7c15ULL + (h1 << 6) + (h1 >> 2));
  }
};

class CodeBlockHighlightCache {
public:
  static CodeBlockHighlightCache &shared()
  {
    static CodeBlockHighlightCache instance;
    return instance;
  }

  bool get(const HighlightCacheKey &key, std::vector<Markdown::HighlightToken> &outTokens)
  {
    std::lock_guard<std::mutex> lock(mutex_);
    auto it = map_.find(key);
    if (it == map_.end()) {
      return false;
    }
    list_.splice(list_.begin(), list_, it->second);
    outTokens = it->second->second;
    return true;
  }

  void set(const HighlightCacheKey &key, const std::vector<Markdown::HighlightToken> &tokens)
  {
    std::lock_guard<std::mutex> lock(mutex_);
    auto it = map_.find(key);
    if (it != map_.end()) {
      it->second->second = tokens;
      list_.splice(list_.begin(), list_, it->second);
      return;
    }
    list_.emplace_front(key, tokens);
    map_[key] = list_.begin();
    if (map_.size() > kMaxEntries) {
      map_.erase(list_.back().first);
      list_.pop_back();
    }
  }

private:
  using Entry = std::pair<HighlightCacheKey, std::vector<Markdown::HighlightToken>>;
  static constexpr size_t kMaxEntries = 256;
  std::mutex mutex_;
  std::list<Entry> list_;
  std::unordered_map<HighlightCacheKey, std::list<Entry>::iterator, HighlightCacheKeyHash> map_;
};

} // namespace

BOOL ENRMApplyHighlightTokens(NSMutableAttributedString *output, NSRange range, NSString *code,
                              NSString *_Nullable language, StyleConfig *config)
{
  if (code.length == 0) {
    return NO;
  }

  HighlightCacheKey cacheKey{
      .language = language.UTF8String ?: "",
      .code = code.UTF8String ?: "",
  };
  std::vector<Markdown::HighlightToken> tokens;
  if (!CodeBlockHighlightCache::shared().get(cacheKey, tokens)) {
    try {
      tokens = Markdown::highlightCode(cacheKey.code, cacheKey.language);
    } catch (...) {
      return NO;
    }
    CodeBlockHighlightCache::shared().set(cacheKey, tokens);
  }
  if (tokens.empty()) {
    return NO;
  }

  NSUInteger cap = MIN(NSMaxRange(range), output.length);
  BOOL applied = NO;
  for (const auto &token : tokens) {
    RCTUIColor *color = [config codeBlockSyntaxColorForToken:(NSInteger)token.type];
    if (!color || token.end <= token.start) {
      continue;
    }
    NSUInteger start = range.location + token.start;
    NSUInteger end = range.location + token.end;
    if (end > cap) {
      continue;
    }
    [output addAttribute:NSForegroundColorAttributeName value:color range:NSMakeRange(start, end - start)];
    applied = YES;
  }
  return applied;
}

NSAttributedString *ENRMHighlightedAttributedCode(NSAttributedString *plainCode, NSString *code,
                                                  NSString *_Nullable language, StyleConfig *config)
{
  if (code.length == 0) {
    return nil;
  }

  NSMutableAttributedString *highlighted = [plainCode mutableCopy];
  BOOL applied = ENRMApplyHighlightTokens(highlighted, NSMakeRange(0, highlighted.length), code, language, config);
  return applied ? highlighted : nil;
}
