import {z} from 'zod';
import {approvedCandidateTools,def,routedProject,relativePath,sha256,uuid,runtimeNodeId,workspaceRootId,ro,create,destructive} from './essentials/tool-definitions.mjs';

const branchName=z.string().min(1).max(255).regex(/^[A-Za-z0-9._\/-]+$/);
const remoteName=z.string().min(1).max(128).regex(/^[A-Za-z0-9._-]+$/);
const openWrite={readOnlyHint:false,destructiveHint:false,openWorldHint:true};

export const candidateTools=[
 ...approvedCandidateTools.slice(0,13),
 def('fs_move_path','Move project path','Move or rename one path within an approved mapped workspace without overwriting the destination. This tool does not delete destination data. Supply expectedSourceSha256 when a regular-file precondition is available.',{...routedProject,sourceRelativePath:relativePath,destinationRelativePath:relativePath,expectedSourceSha256:sha256.optional()},create,{reuse:'ADAPT_THINLY',localEffect:true}),
 def('fs_delete_path','Delete project path','Delete exactly one approved project regular file or one empty directory. Regular-file deletion requires the current SHA-256. This tool does not recursively delete non-empty directories; use the high-impact host path only with explicit intent if such an operation is genuinely required.',{...routedProject,relativePath,expectedKind:z.enum(['regular_file','empty_directory']),expectedSha256:sha256.optional()},destructive,{reuse:'ADAPT_THINLY',localEffect:true}),

 ...approvedCandidateTools.slice(13,19),

 def('process_start_host','Start host-user process','Power-tool / escape hatch: start one owned process as the logged-in macOS user on an eligible PERSONAL_NODE, or on a SHARED_NODE only when ADMIN explicitly enabled broad host power for its dedicated team account. Prefer focused filesystem/Git tools when they cover the requested action.',{...routedProject,executable:z.string().min(1).max(4096).regex(/^\//),argv:z.array(z.string().max(8192)).max(48),cwd:z.string().min(1).max(4096).describe('Project-relative working directory inside the mapped project, for example . or subdir. Absolute host paths are not accepted or disclosed.'),timeoutMs:z.number().int().min(100).max(3600000).optional(),idempotencyKey:uuid}, {readOnlyHint:false,destructiveHint:true,openWorldHint:true},{reuse:'REUSE_AS_IS',localEffect:true,powerTool:true}),
 ...approvedCandidateTools.slice(19),

 def('git_get_status','Get Git status','Read branch/upstream and bounded working-tree status for one mapped Git project. Does not fetch remote state or modify the repository.',{...routedProject,maxEntries:z.number().int().min(1).max(500).optional()},ro,{reuse:'ADAPT_THINLY',localEffect:true}),
 def('git_get_diff','Get Git diff','Read a bounded Git diff for one mapped repository. Choose unstaged, staged, or combined local changes. Does not stage, commit, or contact a remote.',{...routedProject,scope:z.enum(['unstaged','staged','all']).optional(),maxBytes:z.number().int().min(1).max(524288).optional()},ro,{reuse:'ADAPT_THINLY',localEffect:true}),
 def('git_get_history','Get Git history','Read bounded local commit history for one mapped repository, optionally limited to one project-relative path. Does not fetch or mutate refs.',{...routedProject,relativePath:relativePath.optional(),limit:z.number().int().min(1).max(100).optional()},ro,{reuse:'ADAPT_THINLY',localEffect:true}),
 def('git_list_branches','List Git branches','List bounded local and optionally already-known remote-tracking branches in one mapped repository. Does not contact a remote or switch branches.',{...routedProject,includeRemoteTracking:z.boolean().optional(),limit:z.number().int().min(1).max(250).optional()},ro,{reuse:'ADAPT_THINLY',localEffect:true}),
 def('git_create_branch','Create Git branch','Create one new local branch in a mapped repository without switching to it. Does not delete, overwrite, push, or rewrite existing branches.',{...routedProject,branchName,startPoint:z.string().min(1).max(255).optional()},create,{reuse:'ADAPT_THINLY',localEffect:true}),
 def('git_switch_branch','Switch Git branch','Switch to one existing local branch when Git reports the working tree can be switched safely. Does not create, delete, reset, or force a branch.',{...routedProject,branchName},create,{reuse:'ADAPT_THINLY',localEffect:true}),
 def('git_stage_files','Stage Git paths','Stage only the supplied project-relative paths in one mapped repository, including intended deletions represented by those pathspecs. Returns a staged-diff SHA-256 for commit preconditioning. Does not commit or push.',{...routedProject,paths:z.array(relativePath.min(1)).min(1).max(128)},create,{reuse:'ADAPT_THINLY',localEffect:true}),
 def('git_create_commit','Create Git commit','Create one local commit from the already staged index only when the staged diff matches expectedStagedDiffSha256. Does not stage files, push, amend, or rewrite history.',{...routedProject,message:z.string().min(1).max(4096),expectedStagedDiffSha256:sha256},create,{reuse:'ADAPT_THINLY',localEffect:true}),
 def('git_clone_repository','Clone Git repository','Clone one repository into a pre-approved workspace root on an explicitly selected runtime node. This creates files only; it does not create or map a Business logical project. Use runtime_map_project separately after clone when the checkout should become a Business project mapping.',{runtimeNodeId,workspaceRootId,repositoryUrl:z.string().url().max(2048),directoryName:z.string().min(1).max(255).regex(/^[A-Za-z0-9._-]+$/)},openWrite,{reuse:'ADAPT_THINLY',localEffect:true}),
 def('git_fetch_remote','Fetch Git remote','Fetch refs from one configured Git remote for a mapped repository. Does not merge, reset, switch branches, or push.',{...routedProject,remoteName:remoteName.optional()},openWrite,{reuse:'ADAPT_THINLY',localEffect:true}),
 def('git_pull_ff_only','Fast-forward Git branch','Update the current branch only by a fast-forward pull from its configured upstream. Refuses merge commits, rebase, reset, and force semantics.',{...routedProject},openWrite,{reuse:'ADAPT_THINLY',localEffect:true}),
 def('git_push_branch','Push Git branch','Push the current or named branch to its configured/selected remote without force, remote deletion, tag deletion, or history rewrite. External Git provider permissions and branch protection remain authoritative.',{...routedProject,branchName:branchName.optional(),remoteName:remoteName.optional()},openWrite,{reuse:'ADAPT_THINLY',localEffect:true}),
 def('github_create_pull_request','Create GitHub pull request','Create one GitHub pull request for the current/named pushed branch. Does not merge the PR, bypass review/CI, modify branch protection, or force-push.',{...routedProject,title:z.string().min(1).max(256),body:z.string().max(16384).optional(),baseBranch:branchName.optional(),headBranch:branchName.optional(),draft:z.boolean().optional()},openWrite,{reuse:'ADAPT_THINLY',localEffect:true})
];

export function toOpenAiWireInputSchema(tool){
  const schema=z.toJSONSchema(tool.inputSchema);
  // ChatGPT Business connector compatibility: fresh-app live canaries reject
  // valid absolute paths even when the OpenAI-facing pattern is normalized to '^/'.
  // Keep the authoritative SDK/Zod runtime absolute-path validator unchanged,
  // but omit this one host-side pattern so valid calls can reach MCP. The server
  // still rejects non-absolute executable paths before any process can start.
  if(tool.name==='process_start_host'&&schema?.properties?.executable){
    delete schema.properties.executable.pattern;
    schema.properties.executable.description='Absolute POSIX executable path. The MCP server independently rejects non-absolute paths.';
  }
  return schema;
}

export const candidateToolByName=new Map(candidateTools.map(tool=>[tool.name,tool]));
