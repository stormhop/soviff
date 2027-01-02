#import <AppKit/AppKit.h>
#import <WebKit/WebKit.h>

@interface WKPreferences (TovvuFeatures)
+ (NSArray *)_features;
- (void)_setEnabled:(BOOL)enabled forFeature:(id)feature;
@end

@protocol TovvuWebViewWindow
- (WKWebView *)webView;
@end

void tovvu_use_display_refresh_rate(void *handle) {
	id window = (__bridge id)handle;
	if (![window respondsToSelector:@selector(webView)]) return;
	WKPreferences *preferences = [(id<TovvuWebViewWindow>)window webView].configuration.preferences;
	if (![WKPreferences respondsToSelector:@selector(_features)]) return;
	if (![preferences respondsToSelector:@selector(_setEnabled:forFeature:)]) return;
	for (id feature in [WKPreferences _features]) {
		if (![feature respondsToSelector:@selector(key)]) continue;
		if ([[feature valueForKey:@"key"] isEqual:@"PreferPageRenderingUpdatesNear60FPSEnabled"]) {
			[preferences _setEnabled:NO forFeature:feature];
			return;
		}
	}
}
