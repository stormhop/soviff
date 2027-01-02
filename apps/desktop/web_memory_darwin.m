#import <AppKit/AppKit.h>
#import <WebKit/WebKit.h>

@interface WKProcessPool (TovvuMemory)
- (void)_garbageCollectJavaScriptObjectsForTesting;
@end

@protocol TovvuMemoryWindow
- (WKWebView *)webView;
@end

void tovvu_wake_web_memory(void *handle) {
	id window = (__bridge id)handle;
	if (![window respondsToSelector:@selector(webView)]) return;
	WKProcessPool *pool = [(id<TovvuMemoryWindow>)window webView].configuration.processPool;
	if (![pool respondsToSelector:@selector(_garbageCollectJavaScriptObjectsForTesting)]) return;
	[pool _garbageCollectJavaScriptObjectsForTesting];
}
