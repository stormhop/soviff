#include "assertion.h"
#include <IOKit/pwr_mgt/IOPMLib.h>

int acquireIdleAssertion(uint32_t *id) {
    return IOPMAssertionCreateWithName(kIOPMAssertionTypePreventUserIdleSystemSleep,
        kIOPMAssertionLevelOn, CFSTR("Hunklo Keep awake"), id);
}
int releaseIdleAssertion(uint32_t id) {
    return IOPMAssertionRelease(id);
}
