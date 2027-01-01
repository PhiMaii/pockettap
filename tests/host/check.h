#ifndef CHECK_H
#define CHECK_H
#include <stdio.h>

static int checks_failed;
static const char *current_test;

#define CHECK_EQ(actual, expected)                                                                 \
	do {                                                                                       \
		long a_ = (long)(actual), e_ = (long)(expected);                                   \
		if (a_ != e_) {                                                                    \
			printf("FAIL %s (%s:%d): %s = %ld, erwartet %ld\n", current_test,          \
			       __FILE__, __LINE__, #actual, a_, e_);                               \
			checks_failed++;                                                           \
		}                                                                                  \
	} while (0)

#define RUN(test)                                                                                  \
	do {                                                                                       \
		int before_ = checks_failed;                                                       \
		current_test = #test;                                                              \
		test();                                                                            \
		if (checks_failed == before_) {                                                    \
			printf("ok   %s\n", #test);                                                \
		}                                                                                  \
	} while (0)

#endif
