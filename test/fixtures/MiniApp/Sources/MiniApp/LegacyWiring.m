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
