#import "LegacyWiring.h"

@implementation LegacySplitController
- (void)viewDidLoad {
    [super viewDidLoad];
    self.delegate = self;
}
@end

@implementation LegacyFormController
- (void)viewDidLoad {
    [super viewDidLoad];
    self->_nameField = [[UITextField alloc] init];
    self->_nameField.delegate = self;
}
@end

@implementation LegacyCheckoutController
@end

@implementation LegacyCartController
- (void)checkout {
    [self.navigationController pushViewController:[[LegacyCheckoutController alloc] init] animated:YES];
}
@end

@implementation LegacyCheckoutRouter
- (void)finish {
    [self.viewController.navigationController popViewControllerAnimated:YES];
}
@end

@implementation LegacyHomeController
@end

@implementation LegacyAboutController
- (void)close {
    [self dismissViewControllerAnimated:YES completion:nil];
}
@end

@implementation LegacyLinkHandler
- (void)openAbout {
    [self.home presentViewController:[[LegacyAboutController alloc] init] animated:YES completion:nil];
}
@end
