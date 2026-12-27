// Descriptor-relative operations only. The caller supplies database identities,
// never contents from a workflow or from a directory marker.
#define _GNU_SOURCE
#include <sys/stat.h>
#include <fcntl.h>
#include <unistd.h>
#include <dirent.h>
#include <errno.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdint.h>
#ifdef __APPLE__
#include <sys/mount.h>
#else
#include <linux/fs.h>
#endif
#define CHECK(x) do { if (!(x)) exit(2); } while (0)
#define FLAGS (O_RDONLY|O_DIRECTORY|O_NOFOLLOW|O_CLOEXEC)
static uint64_t mount_id(int fd) {
#ifdef __APPLE__
  struct statfs info;
  CHECK(fstatfs(fd,&info)==0 && (info.f_flags & MNT_LOCAL));
  return ((uint64_t)(uint32_t)info.f_fsid.val[0] << 32) | (uint32_t)info.f_fsid.val[1];
#else
  struct statx info;
  const unsigned required = STATX_MNT_ID | STATX_BTIME;
  CHECK(!statx(fd,"",AT_EMPTY_PATH,required,&info) && (info.stx_mask & required) == required);
  return info.stx_mnt_id;
#endif
}
static void match(int fd,const char *expected) {
  struct stat s;
  CHECK(fstat(fd,&s)==0 && S_ISDIR(s.st_mode));
#ifdef __APPLE__
  long long birth=s.st_birthtimespec.tv_sec*1000000000LL+s.st_birthtimespec.tv_nsec;
#else
  struct statx info;
  CHECK(!statx(fd,"",AT_EMPTY_PATH,STATX_BTIME,&info) && (info.stx_mask & STATX_BTIME));
  long long birth=info.stx_btime.tv_sec*1000000000LL+info.stx_btime.tv_nsec;
#endif
  char key[128];
  snprintf(key,sizeof key,"%llu:%llu:%lld",(unsigned long long)s.st_dev,(unsigned long long)s.st_ino,birth);
  CHECK(!strcmp(key,expected));
}
static int walk(const char *path,int *parent) {
  CHECK(*path=='/' && strlen(path)<4096);
  char *p=strdup(path),*rest=NULL;
  int fd=open("/",FLAGS);
  for(char *part=strtok_r(p,"/",&rest);part;part=strtok_r(NULL,"/",&rest)){
    CHECK(strcmp(part,".") && strcmp(part,".."));
    if(*parent>=0)close(*parent);
    *parent=fd;
    fd=openat(fd,part,FLAGS);
    CHECK(fd>=0);
  }
  free(p);
  return fd;
}
static int child(int root,const char *name,const char *expected){
  int fd=openat(root,name,FLAGS);
  CHECK(fd>=0 && mount_id(fd)==mount_id(root));
  match(fd,expected);
  return fd;
}
static void same(int parent,const char *name,int fd){
  struct stat a,b;
  CHECK(!fstat(fd,&a)&&!fstatat(parent,name,&b,AT_SYMLINK_NOFOLLOW));
  CHECK(a.st_ino==b.st_ino && a.st_dev==b.st_dev);
}
#ifndef OPEN_RUN
static int remaining=128;
static void drain(int fd,int depth){
  CHECK(depth<48);
  DIR *dir=fdopendir(dup(fd));
  CHECK(dir);
  for(;;){
    errno=0;
    struct dirent *e=readdir(dir);
    if(!e){CHECK(!errno);break;}
    const char *name=e->d_name;
    if(!strcmp(name,".")||!strcmp(name,".."))continue;
    if(--remaining<=0){puts("more");exit(0);}
    struct stat s;
    CHECK(!fstatat(fd,name,&s,AT_SYMLINK_NOFOLLOW));
    if(S_ISDIR(s.st_mode)){
      int sub=openat(fd,name,FLAGS);
      CHECK(sub>=0 && mount_id(fd)==mount_id(sub));
      same(fd,name,sub);
      drain(sub,depth+1);
      same(fd,name,sub);
      CHECK(!unlinkat(fd,name,AT_REMOVEDIR));
      close(sub);
    }else CHECK(!unlinkat(fd,name,0));
  }
  closedir(dir);
}
#else
#import <AppKit/AppKit.h>
static void handoff(int root,int fd,char **args){
  const char *name=args[5],*expected=args[6];
  @autoreleasepool {
    char path[MAXPATHLEN];
    CHECK(!fcntl(fd,F_GETPATH,path));
    NSURL *url=[[NSURL fileURLWithFileSystemRepresentation:path isDirectory:YES relativeToURL:nil] fileReferenceURL];
    CHECK(url && [url isFileReferenceURL]);
    NSURL *resolved=[url filePathURL];
    CHECK(resolved);
    int ref=open([resolved fileSystemRepresentation],FLAGS);
    CHECK(ref>=0 && mount_id(fd)==mount_id(ref));
    match(ref,expected);
    // Reopen the complete registered path after URL creation. Checking
    // only a pinned parent misses a swap of the root or its ancestors.
    int parent=-1;
    int current=walk(args[2],&parent);
    match(parent,args[3]);
    match(current,args[4]);
    CHECK(mount_id(current)==mount_id(root));
    same(parent,"runs",root);
    same(current,name,fd);
    CHECK([[NSWorkspace sharedWorkspace] openURL:url]);
    close(ref);
    puts("opened");
  }
}
#endif
int main(int argc,char **argv){
  int parent=-1;
  CHECK(argc==3||argc==8);
  int root=walk(argv[2],&parent);
#ifndef OPEN_RUN
  if(argc==3&&!strcmp(argv[1],"probe")){
    (void)mount_id(root);
    puts("interlock-run-fs-v1");
    return 0;
  }
#endif
  CHECK(argc==8 && parent>=0);
  match(parent,argv[3]);match(root,argv[4]);
  CHECK(mount_id(parent)==mount_id(root));
  const char *id=argv[5],*key=argv[6],*generation=argv[7];
  CHECK(strlen(id)==36 && strspn(id,"0123456789abcdef-")==36);
  CHECK(strlen(generation)==36 && strspn(generation,"0123456789abcdef-")==36);
#ifdef OPEN_RUN
  CHECK(!strcmp(argv[1],"open"));
  int fd=child(root,id,key);
  same(parent,"runs",root);
  handoff(root,fd,argv);
#else
  CHECK(!strcmp(argv[1],"remove"));
  char stage[64];
  snprintf(stage,sizeof stage,".removing-%s",generation);
  struct stat info;
  if(fstatat(root,stage,&info,AT_SYMLINK_NOFOLLOW)){
    CHECK(errno==ENOENT);
    int original=child(root,id,key);
    same(parent,"runs",root);
    same(root,id,original);
#ifdef __APPLE__
    CHECK(!renameatx_np(root,id,root,stage,RENAME_EXCL));
#else
    CHECK(!renameat2(root,id,root,stage,RENAME_NOREPLACE));
#endif
    close(original);
  }
  CHECK(fstatat(root,id,&info,AT_SYMLINK_NOFOLLOW)&&errno==ENOENT);
  int fd=child(root,stage,key);
  same(parent,"runs",root);
  drain(fd,0);
  same(root,stage,fd);
  CHECK(!unlinkat(root,stage,AT_REMOVEDIR));
  puts("removed");
#endif
  return 0;
}
