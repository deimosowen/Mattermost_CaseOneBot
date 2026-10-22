// Offline harness: compile the UNMODIFIED upstream engine against recording adapters.
using System;
using System.Linq;
using System.Collections.Generic;
using System.Text.Json;
using GitHubMergeBot;
using NGitLab.Models;
namespace NLog {
    public class Logger { public void Info(params object[] args) {} public void Warn(params object[] args) {} public void Error(params object[] args) {} }
    public static class LogManager { public static Logger GetCurrentClassLogger() => new Logger(); }
}
namespace Octokit { public class NotFoundException : Exception {} }
namespace System.Configuration { public static class ConfigurationManager { public static System.Collections.Specialized.NameValueCollection AppSettings = new System.Collections.Specialized.NameValueCollection { { "JiraProject", "CASEM" } }; } }
namespace NGitLab.Models {
    public enum MergeRequestState { opened, merged }
    public class Branch { public string Name { get; set; } }
    public class MergeRequest { public DateTime ClosedAt { get; set; } }
}
namespace GitHubMergeBot {
    public class JiraIssue { public string Number, Status, Title, ParentIssueKey, IssueType, IssueUrl, FeatureBranchField; public List<string> Labels = new List<string>(); }
}
namespace GitHubMergeBot.TeamCity {
    public class BuildInfo { public int Id; public string BranchName, BuildType, WebUrl, Number; public DateTime StartDate; }
    public class TeamCityService {
        public List<string> Trace;
        public string[] GetBuildQueue(string id) => new string[0];
        public bool RunBuild(string id, string branch) { Trace.Add("resolve-conflicts"); return true; }
        public BuildInfo GetBuildInfo(int id) => null;
        public HashSet<string> GetBuildChanged(int id) => new HashSet<string>();
    }
}
class Scenario { public string[] labels { get; set; } public bool approved { get; set; } public bool mergeable { get; set; } public bool conflicts { get; set; } public bool ignore { get; set; } public int required { get; set; } public int successes { get; set; } public string overall { get; set; } }
class FakeGit : IGitHubService {
    public Scenario S; public List<string> Trace; public PullRequest Pull;
    public User CurrentUser => new User("bot");
    public IEnumerable<PullRequest> GetOpenPullRequests() => new[] { Pull };
    public PullRequest GetPullRequest(int n) => Pull;
    public List<PullRequest> GetPullRequests(MergeRequestRequest r, Func<MergeRequest,bool> f=null) => new List<PullRequest>();
    public IEnumerable<Review> GetReviews(int n) { Trace.Add("reviewers"); return S.approved ? new[] {new Review {Id=5, User=new User("ann"), State="active", commit_id="sha"}} : new Review[0]; }
    public PullRequestBuildState GetPullRequestBuildStatus(int n) => new PullRequestBuildState { OverallStatus = S.overall=="success" ? PullRequestBuildStatus.Success : S.overall=="failure" ? PullRequestBuildStatus.Failure : PullRequestBuildStatus.Pending, Statuses=Enumerable.Range(0,S.successes).ToDictionary(i=>i.ToString(),i=>PullRequestBuildStatus.Success) };
    public bool Merge(int n,string sha) { Trace.Add("merge"); return true; }
    public void DeleteBranch(string b) {Trace.Add("delete-branch");}
    public IEnumerable<Commit> GetPullRequestCommits(int n) => new[] { new Commit {Sha="sha", Message="Feature", DateTime=DateTime.UtcNow} };
    public void DismissReview(int n,int id,string m) {Trace.Add("dismiss-comment");}
    public string GetPullRequestSha(int n) => "sha";
    public void ApprovePullRequest(int n,string c) {Trace.Add("approve");}
    public void ChangeBase(PullRequest p,string b) {Trace.Add("change-base");}
    public IReadOnlyList<string> AddLabels(int n,params string[] labels) {Trace.Add("add-label"); return labels;}
    public void RemoveLabel(int n,string label) {Trace.Add("remove-label");}
    public Branch GetBranch(string b) => new Branch {Name=b};
    public Branch CreateBranch(string b,Branch parent) => new Branch {Name=b};
    public Branch CreateEmptyCommit(Branch b,string m) => b;
    public PullRequest CreatePullRequest(string t,string h,string b,string d) => Pull;
}
class FakeJira : IJiraService {
    public JiraIssue GetIssue(string n) => null;
    public void SetIssueStatus(string n,string a,string c,params string[] fallback) {}
    public IEnumerable<JiraIssue> GetChildIssues(string n) => new JiraIssue[0];
    public void AddComment(string n,string c) {}
    public ICollection<string> GetComments(string n) => new string[0];
    public ICollection<JiraIssue> GetIssues(string q) => new JiraIssue[0];
}
class Program {
    static void Main(string[] args) {
        var scenarios=JsonSerializer.Deserialize<Scenario[]>(System.IO.File.ReadAllText(args[0]));
        var results=new List<List<string>>();
        foreach(var s in scenarios) {
            var trace=new List<string>();
            var git=new FakeGit {S=s,Trace=trace,Pull=new PullRequest(()=>s.mergeable) { Number=1,Title="Title",Body="",Url="https://example.com/mr/1",HeadSha="sha",HeadRef="feature/a",BaseRef="develop",Labels=s.labels,HasConflicts=s.conflicts }};
            var bot=new GitHubMergeBot.GitHubMergeBot(git,new FakeJira(),new GitHubMergeBot.TeamCity.TeamCityService {Trace=trace},
                "Merge after build","Not Merge","Merge without checks","Merge without review","Conflicts","Autoresolve conflicts",
                s.required,s.ignore,"Resolver","фичабранч","Deploy","https://pull{0}.test.case.one/",true,"Back-end",new string[0],"Bug",new string[0],new Dictionary<string,string>(),3,"SkipTaskReopen",new Dictionary<string,string>(),new string[0],new string[0],"","CASEM");
            bot.ProcessPullRequest(git.Pull,new[] {git.Pull}); results.Add(trace);
        }
        System.IO.File.WriteAllText(args[1],JsonSerializer.Serialize(results));
        if(args.Length>2) {
            var bodies=JsonSerializer.Deserialize<string[]>(System.IO.File.ReadAllText(args[2]));
            System.IO.File.WriteAllText(args[3],JsonSerializer.Serialize(bodies.Select(body=>new JiraIssuesParser().Parse(body).ToArray()).ToArray()));
        }
    }
}
