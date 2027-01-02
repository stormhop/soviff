//go:build darwin && cgo

package api

/*
#cgo LDFLAGS: -framework CoreServices
#include <CoreServices/CoreServices.h>
#include <dispatch/dispatch.h>
#include <stdlib.h>
#include <stdint.h>

extern void tovvuFSEventsGoCallback(uintptr_t handle, int count, char **paths);

static void tovvuFSEventsBridge(
	ConstFSEventStreamRef streamRef,
	void *clientCallBackInfo,
	size_t numEvents,
	void *eventPaths,
	const FSEventStreamEventFlags eventFlags[],
	const FSEventStreamEventId eventIds[]
) {
	(void)streamRef;
	(void)eventFlags;
	(void)eventIds;
	tovvuFSEventsGoCallback((uintptr_t)clientCallBackInfo, (int)numEvents, (char **)eventPaths);
}

static void tovvuDispatchNoop(void *ctx) {
	(void)ctx;
}

typedef struct {
	FSEventStreamRef stream;
	dispatch_queue_t queue;
} TovvuFSEventHandle;

static TovvuFSEventHandle *tovvuStartFSEvents(const char **paths, int count, uintptr_t handle) {
	if (count <= 0) {
		return NULL;
	}
	CFStringRef *cfPaths = (CFStringRef *)calloc((size_t)count, sizeof(CFStringRef));
	if (cfPaths == NULL) {
		return NULL;
	}
	int valid = 0;
	for (int i = 0; i < count; i++) {
		CFStringRef s = CFStringCreateWithCString(kCFAllocatorDefault, paths[i], kCFStringEncodingUTF8);
		if (s != NULL) {
			cfPaths[valid++] = s;
		}
	}
	if (valid == 0) {
		free(cfPaths);
		return NULL;
	}
	CFArrayRef arr = CFArrayCreate(kCFAllocatorDefault, (const void **)cfPaths, valid, &kCFTypeArrayCallBacks);
	for (int i = 0; i < valid; i++) {
		CFRelease(cfPaths[i]);
	}
	free(cfPaths);
	if (arr == NULL) {
		return NULL;
	}
	FSEventStreamContext ctx = {0, (void *)handle, NULL, NULL, NULL};
	FSEventStreamCreateFlags flags = kFSEventStreamCreateFlagFileEvents | kFSEventStreamCreateFlagNoDefer;
	FSEventStreamRef stream = FSEventStreamCreate(
		kCFAllocatorDefault,
		tovvuFSEventsBridge,
		&ctx,
		arr,
		kFSEventStreamEventIdSinceNow,
		0.08,
		flags
	);
	CFRelease(arr);
	if (stream == NULL) {
		return NULL;
	}
	dispatch_queue_t queue = dispatch_queue_create("dev.tovvu.fsevents", DISPATCH_QUEUE_SERIAL);
	if (queue == NULL) {
		FSEventStreamRelease(stream);
		return NULL;
	}
	FSEventStreamSetDispatchQueue(stream, queue);
	if (!FSEventStreamStart(stream)) {
		FSEventStreamInvalidate(stream);
		FSEventStreamRelease(stream);
		dispatch_release(queue);
		return NULL;
	}
	TovvuFSEventHandle *h = (TovvuFSEventHandle *)malloc(sizeof(TovvuFSEventHandle));
	if (h == NULL) {
		FSEventStreamStop(stream);
		FSEventStreamInvalidate(stream);
		FSEventStreamRelease(stream);
		dispatch_release(queue);
		return NULL;
	}
	h->stream = stream;
	h->queue = queue;
	return h;
}

static void tovvuStopFSEvents(TovvuFSEventHandle *h) {
	if (h == NULL) {
		return;
	}
	FSEventStreamStop(h->stream);
	FSEventStreamInvalidate(h->stream);
	FSEventStreamRelease(h->stream);
	dispatch_sync_f(h->queue, NULL, tovvuDispatchNoop);
	dispatch_release(h->queue);
	free(h);
}
*/
import "C"

import (
	"errors"
	"runtime/cgo"
	"sync"
	"unsafe"
)

type darwinFSEventWatch struct {
	mu     sync.Mutex
	closed bool
	native *C.TovvuFSEventHandle
	handle cgo.Handle
}

func startPlatformWatch(paths []string, onEvents func([]string)) (platformWatch, error) {
	if len(paths) == 0 {
		return nil, errors.New("No paths to watch")
	}
	cPaths := make([]*C.char, len(paths))
	for i, p := range paths {
		cPaths[i] = C.CString(p)
	}
	defer func() {
		for _, cp := range cPaths {
			C.free(unsafe.Pointer(cp))
		}
	}()

	handle := cgo.NewHandle(onEvents)
	native := C.tovvuStartFSEvents((**C.char)(unsafe.Pointer(&cPaths[0])), C.int(len(cPaths)), C.uintptr_t(handle))
	if native == nil {
		handle.Delete()
		return nil, errors.New("Could not start macOS FSEvents stream")
	}
	return &darwinFSEventWatch{
		native: native,
		handle: handle,
	}, nil
}

func (w *darwinFSEventWatch) Close() {
	w.mu.Lock()
	if w.closed {
		w.mu.Unlock()
		return
	}
	w.closed = true
	native := w.native
	handle := w.handle
	w.native = nil
	w.mu.Unlock()

	C.tovvuStopFSEvents(native)
	handle.Delete()
}
