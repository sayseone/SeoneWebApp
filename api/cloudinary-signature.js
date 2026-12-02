const crypto = require("node:crypto");
module.exports = async function handler(req,res){
 res.setHeader("Cache-Control","no-store"); if(req.method!=="POST")return res.status(405).json({error:"Method not allowed"});
 try{const firebaseApiKey=process.env.FIREBASE_API_KEY||"";if(!firebaseApiKey)return res.status(503).json({error:"Firebase authentication is not configured."});
 const auth=req.headers.authorization||"";const token=auth.startsWith("Bearer ")?auth.slice(7):"";if(!token)return res.status(401).json({error:"Sign in required"});
 const check=await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(firebaseApiKey)}`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({idToken:token})});if(!check.ok)return res.status(401).json({error:"Your session is invalid. Please sign in again."});
 const identity=await check.json();const uid=identity.users?.[0]?.localId;if(!uid)return res.status(401).json({error:"Sign in required"});
 const parsed=new URL(process.env.CLOUDINARY_URL||"");const apiKey=decodeURIComponent(parsed.username);const secret=decodeURIComponent(parsed.password);const cloudName=parsed.hostname;if(!apiKey||!secret||!cloudName)throw new Error("Cloudinary credentials missing");
 const timestamp=Math.floor(Date.now()/1000);const folder=`sayseone/users/${uid}`;const signature=crypto.createHash("sha1").update(`folder=${folder}&timestamp=${timestamp}${secret}`).digest("hex");return res.status(200).json({apiKey,cloudName,timestamp,folder,signature});
 }catch(e){console.error("Cloudinary signing failed:",e.message);return res.status(500).json({error:"Could not prepare upload."});}};