// Path discovery only. No user state files are read and no directory is created.
// https://developer.apple.com/documentation/foundation/filemanager/url(for:in:appropriatefor:create:)
#import <Foundation/Foundation.h>
#include <stdio.h>

int main(int argc,char* argv[]){
  (void)argv;
  @autoreleasepool {
    @try {
      if(argc==1){
        NSError* error=nil;
        NSURL* directory=[[NSFileManager defaultManager] URLForDirectory:NSApplicationSupportDirectory
          inDomain:NSUserDomainMask appropriateForURL:nil create:NO error:&error];
        NSString* path=directory.path;
        if(directory.isFileURL&&path.length>0&&path.length<=4096){
          NSData* encoded=[NSJSONSerialization dataWithJSONObject:@{@"applicationSupport":path} options:0 error:&error];
          if(encoded&&encoded.length<=32768&&fwrite(encoded.bytes,1,encoded.length,stdout)==encoded.length&&
             fputc('\n',stdout)!=EOF&&fflush(stdout)==0)return 0;
        }
      }
    } @catch(NSException* exception){(void)exception;}
  }
  fputs("BUSINESS_STATE_LOCATION_LOOKUP_FAILED\n",stderr);
  return 1;
}
