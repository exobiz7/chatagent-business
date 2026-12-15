import {z} from 'zod';
import {approvedCandidateTools as candidateTools} from './tool-definitions.mjs';

// A fixed product surface, independent of the larger historical candidate set.
// Import only approved schema definitions, never effect services.
const NAMES=Object.freeze([
  'business_get_status','member_get_profile','runtime_list_nodes',
  'runtime_map_project','runtime_unmap_project',
  'fs_list_directory','fs_get_path_info','fs_read_file','fs_get_file_hash',
  'fs_create_directory','fs_create_file','fs_replace_file','fs_patch_file',
  'continuity_get_context','continuity_start_task','continuity_add_checkpoint',
  'continuity_prepare_handoff','continuity_complete_task','continuity_search_history',
  'process_start_isolated','process_get_status','process_read_output','process_terminate_job'
]);

const candidates=new Map(candidateTools.map(tool=>[tool.name,tool]));
const processId=z.string().regex(/^xexec_[a-f0-9]{32}$/);

export const essentialsTools=Object.freeze(NAMES.map(name=>{
  const source=candidates.get(name);
  if(!source)throw Error('BUSINESS_ESSENTIALS_CATALOG_INCOMPLETE');
  let inputSchema=source.inputSchema,description=source.description;
  if(name==='runtime_map_project'){
    // Git verification is deliberately absent from the product execution graph.
    inputSchema=inputSchema.omit({expectedGitRemoteUrl:true});
    description='Map one logical project to an existing directory under an approved root on an explicitly selected runtime node. Requires a unique operation UUID. Returns logical mapping identifiers and revision; does not create or alter repository files.';
  }
  if(name==='runtime_unmap_project')inputSchema=inputSchema.extend({expectedMappingRevision:z.number().int().positive()});
  if(name==='runtime_list_nodes'){
    // The control plane does not yet have a cross-node project-mapping index.
    inputSchema=inputSchema.omit({projectId:true});
    description='List only runtime nodes eligible for the authenticated member, with bounded node state. Approved local root labels and mappings are included only by the matching connected node; local readiness is reported separately.';
  }
  if(name==='fs_list_directory')description='List one bounded directory from an explicitly mapped project on an eligible runtime node.';
  if(name==='process_start_isolated'){
    inputSchema=inputSchema.extend({command:z.string().min(1).max(16384)});
    description='Start one bounded process on the selected node in the isolated STANDARD container runtime. Network is disabled, the container runs with a non-root user and read-only root filesystem, and no Docker socket or Business credential is mounted. Fails closed when the configured container runtime is unavailable.';
  }
  if(['process_get_status','process_read_output','process_terminate_job'].includes(name)){
    inputSchema=inputSchema.extend({processId});
  }
  return Object.freeze({...source,inputSchema,description});
}));

const byName=new Map(essentialsTools.map(tool=>[tool.name,tool]));
export const getEssentialsTool=name=>byName.get(name);
export function essentialsWireTools(){
  return essentialsTools.map(tool=>({
    name:tool.name,title:tool.title,description:tool.description,
    inputSchema:z.toJSONSchema(tool.inputSchema),
    ...(tool.outputSchema?{outputSchema:z.toJSONSchema(tool.outputSchema)}:{}),
    annotations:tool.annotations,securitySchemes:tool.securitySchemes,_meta:tool._meta
  }));
}
