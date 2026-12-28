#import <AppKit/AppKit.h>
#import <WebKit/WebKit.h>

@interface WKProcessPool (SoviffMemory)
- (void)_garbageCollectJavaScriptObjectsForTesting;
@end

@protocol SoviffMemoryWindow
- (WKWebView *)webView;
@end

void soviff_wake_web_memory(void *handle) {
	id window = (__bridge id)handle;
	if (![window respondsToSelector:@selector(webView)]) return;
	WKProcessPool *pool = [(id<SoviffMemoryWindow>)window webView].configuration.processPool;
	if (![pool respondsToSelector:@selector(_garbageCollectJavaScriptObjectsForTesting)]) return;
	[pool _garbageCollectJavaScriptObjectsForTesting];
}
