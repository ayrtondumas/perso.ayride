import {GetParameterCommand,SSMClient} from "@aws-sdk/client-ssm";
import {createApi} from "./strava.js";
import {cached} from "./parameters.js";

const ssm=new SSMClient({});
const read=async name=>(await ssm.send(new GetParameterCommand({Name:process.env.STRAVA_PARAMETERS+"/"+name,WithDecryption:true}))).Parameter.Value.trim();

export const handler=createApi({baseUrl:process.env.BASE_URL,parameter:cached(read)});
