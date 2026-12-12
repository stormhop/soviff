#import <AVFoundation/AVFoundation.h>
#import <ApplicationServices/ApplicationServices.h>
#import <CoreGraphics/CoreGraphics.h>
#import <Foundation/Foundation.h>

static AVMediaType soviff_media_type(int mediaType) {
  return mediaType == 1 ? AVMediaTypeVideo : AVMediaTypeAudio;
}

int soviff_av_permission_status(int mediaType) {
  AVAuthorizationStatus status =
      [AVCaptureDevice authorizationStatusForMediaType:soviff_media_type(mediaType)];
  switch (status) {
    case AVAuthorizationStatusNotDetermined:
      return 0;
    case AVAuthorizationStatusRestricted:
      return 1;
    case AVAuthorizationStatusDenied:
      return 2;
    case AVAuthorizationStatusAuthorized:
      return 3;
    default:
      return -1;
  }
}

int soviff_av_request_permission(int mediaType) {
  dispatch_semaphore_t sem = dispatch_semaphore_create(0);
  __block int granted = 0;
  [AVCaptureDevice requestAccessForMediaType:soviff_media_type(mediaType)
                           completionHandler:^(BOOL ok) {
                             granted = ok ? 1 : 0;
                             dispatch_semaphore_signal(sem);
                           }];
  dispatch_semaphore_wait(sem, dispatch_time(DISPATCH_TIME_NOW, (int64_t)(30 * NSEC_PER_SEC)));
  return granted;
}

int soviff_screen_permission_status(void) {
  return CGPreflightScreenCaptureAccess() ? 1 : 0;
}

int soviff_screen_request_permission(void) {
  return CGRequestScreenCaptureAccess() ? 1 : 0;
}

int soviff_accessibility_status(void) {
  return AXIsProcessTrusted() ? 1 : 0;
}

int soviff_accessibility_request(void) {
  NSDictionary *options = @{(__bridge id)kAXTrustedCheckOptionPrompt : @YES};
  return AXIsProcessTrustedWithOptions((__bridge CFDictionaryRef)options) ? 1 : 0;
}
