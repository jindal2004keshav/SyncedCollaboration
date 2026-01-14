import {Link} from "react-router-dom";
import "./Navbar.css";
import {useAuth} from "../context/AuthProvider";

const Navbar = () => {
    const {auth, logout} = useAuth();
    

    return (
        <>
        <div className="navbar">
            <Link to="/window1">Window1</Link>
            <Link to="/window2">Window2</Link>
            <Link to="/window3">Window3</Link>
        <div className="authBtn">
            {auth?.user ? (
                <button onClick={logout}>Logout</button>
            ) : (
                <>
                    <Link to="/login">Login</Link>
                    <Link to="/signup">Signup</Link>
                </>
            )}
        </div>
        </div>
        </>
    )
}

export default Navbar;